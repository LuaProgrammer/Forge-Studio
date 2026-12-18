// Decals, like Substance's projection tool: an image or a piece of text placed on the model and kept live on
// its paint layer (move, scale, rotate, restyle) until it is baked into the pixels.
// Projections: planar (a box along the surface normal, optionally only what the projector sees), wrap (follows
// the surface like a sticker: coordinates are grown over the mesh from the decal center) and 2D (a rectangle
// in the UV square, placed in the 2D view). Text can also run along a path.
import { charStyles as stylesOf, type CharStyle } from '@forge/drawing/geometry/richtext';
import type { TextRun } from '@forge/drawing/model/types';
import * as THREE from 'three';
import { S, PaintLayer, PathStroke, Ch, PAINT_CH, BrushMaterial, allLayers, Layer, MaskEffect, activeLayer, activeEffect, findLayer, decalPaintHook, pick, pickTool } from '../core/state';
import { RES, layerRT, uvMesh, depthScene, depthMesh, requestRender } from '../core/core';
import { makeRT, pass, renderUV, renderer, RT, FLOAT_OK, HF } from '../gl/gpu';
import { matDecal, matDecalApply, matDecalBump, matDepth, matCommit, HIDE_U } from '../gl/shaders';
import { M, ensureAdjacency } from '../core/model';
import { getTex, readyTex, texError } from '../core/textures';
import { vectorOf, vectorUrl, wantVector } from './svgdecal';
import { chValue, pathCurve } from '../painting/stroke';
import { fillRT, copyInto, newPaintLayer, insertLayer, deleteLayer, multiHooks } from '../layers/layers';
import { decalHooks, decalHooks2, pathHooks2, schedulePaths } from '../paths/paths';
import { drawStrip } from '../paths/pathstrip';
import { pushHistory, structEntry, beginGroup, endGroup } from '../core/history';
import { bus, uid } from '../util';
import { toast } from '../ui/toast';
import { ensureFont, fontReady, cssFamily } from '../core/fonts';
import { fxPicture, lastFxPixels, type DecalFx } from './decalfx';

export interface TextStyle {
  text: string; font: string; bold: boolean; italic: boolean; color: string;
  outline: number; outlineColor: string; spacing: number; lineHeight: number; align: 'left' | 'center' | 'right'; arc: number;
  offset?: number; flip?: boolean;   // text on a path: shift along it, and which side it reads from
  size?: number; fit?: boolean;      // text on a path: letter height (% of the model's size), and kept within the path's length
  /** rich text and effects */
  runs?: TextRun[]; shadow?: TextShadow; glow?: TextGlow; grad?: TextGrad;
}
export interface DecalSrc { kind: 'image' | 'text'; url?: string; rel?: string; embedKey?: string; name?: string; useAlpha?: boolean; text?: TextStyle;
  /** an SVG decal: its vector text and swapped colors (the url is its drawn picture) */ svg?: { text: string; colors: Record<string, string> } }
export type DecalProj = 'planar' | 'wrap' | 'uv';
export interface Decal {
  id: number; name: string; visible: boolean; src: DecalSrc; proj: DecalProj;
  c: THREE.Vector3; n: THREE.Vector3; t: THREE.Vector3;  // center, surface normal, right axis (model space, unit)
  w: number; h: number;                                    // size in model units (h ignored while keepAspect)
  uv: { u: number; v: number; w: number; h: number; a: number }; // 2D placement in the UV square (a in degrees)
  /** The picture turned inside its frame, in degrees (planar and wrap; a 2D decal turns as a whole: uv.a). */
  uvRot?: number;
  depth: number; occlude: boolean; opacity: number; flipX: boolean; /** Turned upside down in its place (flipX: left to right). */ flipY?: boolean; keepAspect: boolean;
  /** What it is made of: a sticker (peeling, torn, faded…) or embroidery. Undefined: just the picture. */
  fx?: DecalFx;
  /** 1 sharp edges (default); lower fades the decal out towards its edges and the ends of its depth. */
  hard?: number;
  ch: BrushMaterial; useImageColor: boolean;
  _wrap?: { key: string; attr: THREE.BufferAttribute };
  mval?: number;                                          // in a mask: the gray it paints (1 white, 0 black)
  tile?: DecalTile;                                        // repeat the picture across the decal
  /** A picture per channel (like a fill layer's channel maps), drawn through the same placement; the main picture
   *  still gives the decal's shape, an opacity map cuts it. Image and text decals keep their own set (switching
   *  between them keeps both). Normal maps only stay live (paint layers keep no normal pixels). */
  mapsBy?: { image?: DecalMaps; text?: DecalMaps };
  /** What it paints, channel by channel (see decalChans; older decals have only `ch` / `useImageColor` / maps). */
  chs?: DecalChans;
  /** The decal fills its whole box (the picture's transparency or brightness does not shape it): for a height,
   *  normal or roughness picture dropped as that channel, the way Substance projects it. */
  fullShape?: boolean;
}
export type DecalMaps = Partial<Record<Ch, DecalMap>>;

// ---------------------------------------------------------------- what a decal paints, channel by channel
/** Where a channel's value comes from: the decal's own picture (its brightness between the dark and light values; for
 *  base color, its colors), one plain color (base color), a picture of its own for that channel, or nothing (the
 *  surface keeps its own). lo / hi: the value where the picture is dark / light (equal: one value). Normal: hi is the
 *  strength (negative sinks), from the picture's outline or from a normal map. */
export type ChanSrc = 'pic' | 'value' | 'map' | 'off';
export interface DecalChan { src: ChanSrc; lo: number; hi: number; color?: string }
export type DecalChans = Partial<Record<Ch, DecalChan>>;
/** The channels a decal can paint, in the order Properties lists them. */
export const DECAL_CH: Ch[] = ['color', 'rough', 'metal', 'height', 'normal', 'emis'];
const off = (): DecalChan => ({ src: 'off', lo: 0, hi: 0 });
/** One-click styles (each sets every channel). */
export const DECAL_STYLES: Record<string, { label: string; icon: string; title: string; chans: () => DecalChans }> = {
  sticker: { label: 'Sticker', icon: 'decal', title: 'Its own colors and its own surface (roughness, no metal): a printed sticker or label', chans: () => ({ color: { src: 'pic', lo: 0, hi: 0 }, rough: { src: 'pic', lo: 0.45, hi: 0.45 }, metal: { src: 'pic', lo: 0, hi: 0 }, height: off(), normal: off(), emis: off() }) },
  paint: { label: 'Paint', icon: 'brush', title: 'Only its colors: painted on, the surface underneath keeps its roughness and relief', chans: () => ({ color: { src: 'pic', lo: 0, hi: 0 }, rough: off(), metal: off(), height: off(), normal: off(), emis: off() }) },
  engraved: { label: 'Engraved', icon: 'sunk', title: 'Cut into the surface: relief only, no color', chans: () => ({ color: off(), rough: off(), metal: off(), height: { src: 'pic', lo: 0.2, hi: 0.2 }, normal: off(), emis: off() }) },
  embossed: { label: 'Embossed', icon: 'raised', title: 'Raised from the surface: relief only, no color', chans: () => ({ color: off(), rough: off(), metal: off(), height: { src: 'pic', lo: 0.8, hi: 0.8 }, normal: off(), emis: off() }) },
  glow: { label: 'Glow sign', icon: 'sun', title: 'Its colors, glowing (emissive): neon, screens, lit signs', chans: () => ({ color: { src: 'pic', lo: 0, hi: 0 }, rough: { src: 'pic', lo: 0.3, hi: 0.3 }, metal: off(), height: off(), normal: off(), emis: { src: 'pic', lo: 1, hi: 1 } }) },
};
/** A decal's channels: its own settings, or (decals from before these existed) worked out from its old fields. */
export function decalChans(d: Decal): DecalChans {
  if (d.chs) return d.chs;
  const out: DecalChans = {}; const maps = decalMaps(d) || {};
  for (const ch of DECAL_CH) {
    const cv = ch === 'normal' ? null : (d.ch as any)[ch];
    if (maps[ch]) out[ch] = ch === 'normal' ? { src: 'map', lo: 0, hi: 1 } : ch === 'height' ? { src: 'map', lo: 0.5, hi: cv?.v ?? 0.8 } : { src: 'map', lo: 0, hi: 1 };
    else if (ch === 'normal' || !cv?.on) out[ch] = off();
    else if (ch === 'color') out[ch] = d.useImageColor ? { src: 'pic', lo: 0, hi: 0 } : { src: 'value', lo: 0, hi: 0, color: cv.v };
    else out[ch] = { src: 'pic', lo: cv.v, hi: cv.v };
  }
  return out;
}
/** The maps of the decal's current kind (image or text). */
export const decalMaps = (d: Decal): DecalMaps | undefined => d.mapsBy?.[d.src.kind];
export interface DecalMap { url: string; rel?: string; name: string; embedKey?: string; flipG?: boolean }
/** Channels a decal map can drive. */
export const DECAL_MAP_CH: Ch[] = ['color', 'height', 'rough', 'metal', 'normal', 'emis', 'opacity'];

export const defaultText = (): TextStyle => ({ text: 'Text', font: 'system-ui', bold: true, italic: false, color: '#ffffff', outline: 0, outlineColor: '#000000', spacing: 0, lineHeight: 1.1, align: 'center', arc: 0 });
/** Settings the next decal starts from (edited in Properties when no decal is selected). */
export const DEC = {
  def: {
    src: { kind: 'text', text: defaultText() } as DecalSrc, proj: 'planar' as DecalProj, size: 0.18, depth: 0.5, hard: 1, occlude: true, opacity: 1, flipX: false, keepAspect: true, useImageColor: true, tile: undefined as DecalTile | undefined, flipY: false, fx: undefined as DecalFx | undefined,
  },
  sel: null as Decal | null, layer: null as Layer | null,
  /** For the very next decal only (a picture dropped as one channel): its shape, maps and channels. */
  once: null as null | { fullShape?: boolean; mapsBy?: Decal['mapsBy']; ch?: Decal['ch']; useImageColor?: boolean; name?: string },
  /** The channel maps and channels that came with the current decal picture (a decal asset with maps): every new
   *  decal of that picture gets them. */
  kit: null as null | { mapsBy: Decal['mapsBy']; chs: DecalChans },
};
/** The decal settings as they start out (reset arrows). */
export const DEC0 = { ...DEC.def };

// ---------------------------------------------------------------- pictures
const textCache = new Map<string, { tex: THREE.CanvasTexture; aspect: number; fallback: boolean; n: number }>();
/** Rich text: a style for the characters s … e−1 of the text (on top of the decal's own color, bold, italic). */
export type { TextRun };
export interface TextShadow { on: boolean; color: string; dist: number; angle: number; blur: number; opacity: number }
export interface TextGlow { on: boolean; color: string; size: number; strength: number }
export interface TextGrad { on: boolean; from: string; to: string; angle: number }
export type { CharStyle };
/** Per character styles from the runs (later runs win). */
export const charStyles = (st: TextStyle): CharStyle[] => stylesOf(st.text, st.runs);
/** Draw a text style onto a canvas: several lines or one bent along an arc, per character colors / bold / italic /
 *  underline, outline, letter spacing, a gradient fill, a drop shadow and a glow. */
export function textCanvas(st: TextStyle, px = 160) {
  const fontOf = (b: boolean, it: boolean) => `${it ? 'italic ' : ''}${b ? '700 ' : ''}${px}px ${cssFamily(st.font)}, sans-serif`;
  const c = document.createElement('canvas'); let ctx = c.getContext('2d')!;
  const sp = `${st.spacing * px * 0.1}px`; const setSp = () => { (ctx as any).letterSpacing = sp; };
  const text = st.text || ' '; const cs = charStyles({ ...st, text });
  const ol = Math.max(0, st.outline) * px * 0.12;
  const sh = st.shadow?.on ? st.shadow : null, gl = st.glow?.on ? st.glow : null;
  const shOff = sh ? sh.dist * px * 0.25 : 0, shBlur = sh ? sh.blur * px * 0.25 : 0, glR = gl ? gl.size * px * 0.35 : 0;
  const pad = Math.ceil(ol + px * 0.12 + Math.max(glR * 1.6, shOff + shBlur * 1.5));
  // the pieces: runs of characters sharing a style, each placed (x, y, turn) with its font
  interface Piece { t: string; x: number; y: number; r: number; font: string; color: string; under: boolean; w: number }
  const pieces: Piece[] = [];
  const styleKey = (i: number) => { const x = cs[i] || {}; return [x.color ?? st.color, x.bold ?? st.bold, x.italic ?? st.italic, !!x.under]; };
  ctx.font = fontOf(st.bold, st.italic); setSp();
  const lines = text.split('\n');
  let W = 8, H = 8;
  if (Math.abs(st.arc) > 1 && lines.length === 1) {
    // one line bent along a circle: arc = degrees the text spans (positive bows upward)
    const chars = [...lines[0]];
    const ws = chars.map((ch, i) => { const [, b, it] = styleKey(i); ctx.font = fontOf(b as boolean, it as boolean); return ctx.measureText(ch).width + st.spacing * px * 0.1; });
    const total = ws.reduce((a, b) => a + b, 0) || 1; const ang = THREE.MathUtils.degToRad(Math.abs(st.arc)); const R = total / ang; const sgn = st.arc > 0 ? 1 : -1;
    let acc = -total / 2;
    chars.forEach((ch, i) => {
      const mid = acc + ws[i] / 2; const th = mid / R; acc += ws[i]; const [col, b, it, u] = styleKey(i);
      pieces.push({ t: ch, x: R * Math.sin(th), y: sgn * (R - R * Math.cos(th)), r: sgn * th, font: fontOf(b as boolean, it as boolean), color: col as string, under: u as boolean, w: ws[i] });
    });
    const ext = px * 0.75 + pad;
    const minX = Math.min(...pieces.map((p) => p.x)) - ext, maxX = Math.max(...pieces.map((p) => p.x)) + ext, minY = Math.min(...pieces.map((p) => p.y)) - ext, maxY = Math.max(...pieces.map((p) => p.y)) + ext;
    for (const p of pieces) { p.x -= minX; p.y -= minY; }
    W = Math.ceil(maxX - minX); H = Math.ceil(maxY - minY);
  } else {
    const lh = px * st.lineHeight; let at = 0; const rows: { segs: { t: string; s: number }[]; w: number }[] = [];
    for (const l of lines) {
      // split the line where the style changes
      const segs: { t: string; s: number }[] = []; let k0 = at;
      for (let i = at; i <= at + l.length; i++) {
        if (i === at + l.length || (i > k0 && JSON.stringify(styleKey(i)) !== JSON.stringify(styleKey(k0)))) { if (i > k0) segs.push({ t: text.slice(k0, i), s: k0 }); k0 = i; }
      }
      let w = 0; for (const g of segs) { const [, b, it] = styleKey(g.s); ctx.font = fontOf(b as boolean, it as boolean); w += ctx.measureText(g.t).width; }
      rows.push({ segs, w }); at += l.length + 1;
    }
    W = Math.max(8, Math.ceil(Math.max(...rows.map((r) => r.w)) + pad * 2)); H = Math.ceil(lh * (lines.length - 1) + px * 1.25 + pad * 2);
    rows.forEach((row, li) => {
      const y = pad + px * 0.62 + li * lh; let x = st.align === 'left' ? pad : st.align === 'right' ? W - pad - row.w : (W - row.w) / 2;
      for (const g of row.segs) { const [col, b, it, u] = styleKey(g.s); const font = fontOf(b as boolean, it as boolean); ctx.font = font; const w = ctx.measureText(g.t).width; pieces.push({ t: g.t, x, y, r: 0, font, color: col as string, under: u as boolean, w }); x += w; }
    });
  }
  c.width = W; c.height = H; ctx = c.getContext('2d')!; setSp(); ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  const arc = Math.abs(st.arc) > 1 && lines.length === 1; ctx.textAlign = arc ? 'center' : 'left';
  const each = (fn: (p: Piece) => void, dx = 0, dy = 0) => { for (const p of pieces) { ctx.save(); ctx.translate(p.x + dx, p.y + dy); ctx.rotate(p.r); ctx.font = p.font; fn(p); ctx.restore(); } };
  const shape = (p: Piece) => { if (ol > 0) { ctx.lineWidth = ol * 2; ctx.strokeText(p.t, 0, 0); } ctx.fillText(p.t, 0, 0); if (p.under) ctx.fillRect(arc ? -p.w / 2 : 0, px * 0.42, p.w, px * 0.07); };
  // glow: the letters' shape blurred in the glow color, stacked for strength
  if (gl) {
    ctx.save(); ctx.filter = `blur(${glR}px)`; ctx.fillStyle = ctx.strokeStyle = gl.color;
    const n = Math.max(1, Math.round(gl.strength * 3)); for (let i = 0; i < n; i++) each(shape);
    ctx.restore();
  }
  // drop shadow: the shape moved and blurred
  if (sh) {
    const a = THREE.MathUtils.degToRad(sh.angle); ctx.save(); ctx.filter = shBlur > 0.5 ? `blur(${shBlur}px)` : 'none'; ctx.globalAlpha = sh.opacity;
    ctx.fillStyle = ctx.strokeStyle = sh.color; each(shape, Math.cos(a) * shOff, Math.sin(a) * shOff); ctx.restore();
  }
  // outline, then the letters
  if (ol > 0) { ctx.strokeStyle = st.outlineColor; ctx.lineWidth = ol * 2; each((p) => { ctx.strokeText(p.t, 0, 0); if (p.under) { ctx.fillStyle = st.outlineColor; ctx.fillRect((arc ? -p.w / 2 : 0) - ol, px * 0.42 - ol, p.w + ol * 2, px * 0.07 + ol * 2); } }); }
  // a gradient fill runs across the whole text: each piece gets it in its own (moved, turned) space
  const G = st.grad?.on ? st.grad : null; const ga = G ? THREE.MathUtils.degToRad(G.angle) : 0, gr = Math.hypot(W, H) / 2;
  const g0 = [W / 2 - Math.sin(ga) * gr, H / 2 - Math.cos(ga) * gr], g1 = [W / 2 + Math.sin(ga) * gr, H / 2 + Math.cos(ga) * gr];
  for (const p of pieces) {
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.font = p.font;
    if (G && p.color === st.color) {
      const cr = Math.cos(-p.r), sr = Math.sin(-p.r); const loc = (q: number[]) => { const x = q[0] - p.x, y = q[1] - p.y; return [x * cr - y * sr, x * sr + y * cr]; };
      const [a0, a1] = [loc(g0), loc(g1)]; const lg = ctx.createLinearGradient(a0[0], a0[1], a1[0], a1[1]); lg.addColorStop(0, G.from); lg.addColorStop(1, G.to); ctx.fillStyle = lg;
    } else ctx.fillStyle = p.color;
    ctx.fillText(p.t, 0, 0); if (p.under) ctx.fillRect(arc ? -p.w / 2 : 0, px * 0.42, p.w, px * 0.07);
    ctx.restore();
  }
  return c;
}
/** Words as a picture. `long`: how many texels its long side covers; big words are drawn bigger, so they stay sharp. */
function textTexture(st: TextStyle, long = 0): { tex: THREE.Texture; aspect: number; fallback: boolean; n: number } {
  let k = 1; const small = long ? textTexture(st) : null;
  if (small) { const im = small.tex.image as HTMLCanvasElement, L = Math.max(im.width, im.height); while (k < 16 && L * k < long * 1.5 && L * k * 2 <= 8192 && im.width * im.height * k * k * 4 <= 17e6) k *= 2; if (k === 1) return small; }
  const key = (k > 1 ? k + '|' : '') + JSON.stringify(st); let e = textCache.get(key);
  const ready = fontReady(st.font);
  if (e && (!e.fallback || !ready)) { textCache.delete(key); textCache.set(key, e); return e; }
  if (!ready) ensureFont(st.font).catch(() => {});
  const cv = textCanvas(st, 160 * k); const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.NoColorSpace; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.anisotropy = 4;
  e?.tex.dispose();
  e = { tex, aspect: small?.aspect ?? cv.width / cv.height, fallback: !ready, n: cv.width * cv.height }; textCache.delete(key); textCache.set(key, e);
  // the ones used longest ago go: 40 are kept, or fewer big ones
  let sum = 0; for (const x of textCache.values()) sum += x.n;
  for (const [k0, v0] of [...textCache]) { if (v0 === e || v0 === (small as unknown) || (textCache.size <= 40 && sum <= 40e6)) break; sum -= v0.n; v0.tex.dispose(); textCache.delete(k0); }
  return e;
}
bus.on('font-loaded', () => { for (const L of allLayers()) if (L.type === 'paint' && (layerDecals(L).some((d) => d.src.kind === 'text') || L.paths?.some((p) => (p as any).text))) schedulePaths(L); });
/** Where the shape of a decal's picture comes from. */
export const shapeOf = (d: Pick<Decal, 'src' | 'fullShape'>): 'alpha' | 'bright' | 'all' => (d.fullShape ? 'all' : d.src.kind === 'text' || d.src.useAlpha !== false ? 'alpha' : 'bright');
/** The decal's picture and its width / height ratio, or null while the image loads. A sticker or embroidery also has
 *  `detail`: its relief (red), roughness (green) and metal (blue). */
export function decalPicture(d: Decal, px = 0): { tex: THREE.Texture; aspect: number; detail?: THREE.Texture; normal?: THREE.Texture | null } | null {
  // (a finish reads its picture at one size, so it isn't worked out again while the decal is being scaled)
  const p = plainPicture(d, d.fx ? Math.min(px, 1300) : px);
  return p && d.fx ? fxPicture(d.fx, p.tex, shapeOf(d), px) : p;
}
/** Set when a smaller drawing stood in for one that is still being made: draw again when it is there. */
let standIn = false;
/** The picture itself, before it is made into anything. `px`: how many texels its long side covers (words and vector
 *  drawings are drawn for that size). */
export function plainPicture(d: Pick<Decal, 'src'>, px = 0): { tex: THREE.Texture; aspect: number } | null {
  if (d.src.kind === 'text') return textTexture(d.src.text || defaultText(), px);
  const v = d.src.svg ? vectorOf(d.src.svg) : null;
  if (v) {
    wantVector(v, px); const url = vectorUrl(v); let tex = getTex(url);
    if (tex) v.shown = url; else if (!texError(url)) { tex = v.shown ? readyTex(v.shown) : null; if (!tex) return null; standIn = true; }
    if (tex) return { tex, aspect: v.aspect };
  }
  if (!d.src.url) return null;
  const tex = getTex(d.src.url); if (!tex) return null;
  const im: any = tex.image; return { tex, aspect: im?.width && im?.height ? im.width / im.height : 1 };
}
const waiting = new Set<Layer>();
/** Does a picture have transparency? Opacity maps with transparency (a sign cut out of a PNG) use it; pictures
 *  without use their brightness (white shows, black cuts). Checked once on a tiny copy, then remembered. */
const transp = new Map<string, boolean | null>();
function hasTransparency(url: string): boolean | null {
  if (transp.has(url)) return transp.get(url)!;
  transp.set(url, null);
  (async () => {
    let r = false;
    try {
      const b = await (await fetch(url)).blob(); const bmp = await createImageBitmap(b, { resizeWidth: 64, resizeHeight: 64, premultiplyAlpha: 'none' });
      const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!; g.drawImage(bmp, 0, 0); bmp.close();
      const px = g.getImageData(0, 0, 64, 64).data; for (let i = 3; i < px.length; i += 4) if (px[i] < 250) { r = true; break; }
    } catch { /* unreadable: treat as plain */ }
    transp.set(url, r); bus.emit('tex-loaded', url);
  })();
  return null;
}
bus.on('tex-loaded', () => { for (const L of waiting) schedulePaths(L); waiting.clear(); });
bus.on('sets-cleared', () => { waiting.clear(); early.clear(); });

export const layerDecals = (L: Layer): Decal[] => ((L as any).decals as Decal[]) || [];
/** Where a decal lives: on a paint layer, or in a mask's paint effect (text and images in masks stay editable). */
export interface DecalHome { L: Layer; e: MaskEffect | null; list: Decal[] }
export function decalHomeOf(d: Decal): DecalHome | null {
  for (const L of allLayers()) {
    const own = (L as any).decals as Decal[] | undefined; if (own?.includes(d)) return { L, e: null, list: own };
    for (const e of L.mask?.effects || []) { const l = (e as any).decals as Decal[] | undefined; if (l?.includes(d)) return { L, e, list: l }; }
  }
  return null;
}
/** The decals the tool shows and edits now: the selected paint layer's, or the selected mask paint effect's. */
export function currentDecalHome(): DecalHome | null {
  const L = activeLayer(); if (!L) return null;
  if (S.target === 'content') return L.type === 'paint' ? { L, e: null, list: ((L as any).decals ||= []) } : null;
  if (!L.mask) return null;
  let e = activeEffect(); if (!e || e.type !== 'paint') e = [...L.mask.effects].reverse().find((x) => x.type === 'paint') || null;
  return e ? { L, e, list: ((e as any).decals ||= []) } : null;
}
export const currentDecals = (): Decal[] => currentDecalHome()?.list || [];
/** Tiling of a decal's picture: once (default), repeat or mirror, with tile counts, a gap and a row shift. */
export interface DecalTile { mode: 'once' | 'repeat' | 'mirror'; x: number; y: number; gap: number; stagger: number }
export const tileOf = (d: { tile?: DecalTile }): DecalTile => d.tile || { mode: 'once', x: 1, y: 1, gap: 0, stagger: 0 };
/** Width / height the decal keeps when proportions are locked: the picture's, times the tile counts. */
export const decalAspect = (d: Decal, aspect: number) => { const t = tileOf(d); return t.mode === 'once' ? aspect : (aspect * Math.max(0.1, t.x)) / Math.max(0.1, t.y); };
export const decalSize = (d: Decal, aspect: number) => { const a = decalAspect(d, aspect); return { hw: d.w / 2, hh: (d.keepAspect ? d.w / a : d.h) / 2, uhw: d.uv.w / 2, uhh: (d.keepAspect ? d.uv.w / a : d.uv.h) / 2 }; };
export const decalB = (d: Decal) => new THREE.Vector3().crossVectors(d.n, d.t).normalize();

// ---------------------------------------------------------------- wrap coordinates (grown over the surface)
interface Graph { pos: Float32Array; nrm: Float32Array; start: Int32Array; nbr: Int32Array; nv: number }
function graph(): Graph {
  const md = M.model as any; if (md._graph) return md._graph;
  const { vid, nv } = ensureAdjacency(); const g = md.geometry as THREE.BufferGeometry; const idx = g.index!.array; const P = g.attributes.position.array as Float32Array;
  const T = idx.length / 3; const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < T; t++) {
    for (let k = 0; k < 3; k++) { const v = vid[t * 3 + k], gi = idx[t * 3 + k] * 3; pos[v * 3] = P[gi]; pos[v * 3 + 1] = P[gi + 1]; pos[v * 3 + 2] = P[gi + 2]; }
    a.fromArray(P, idx[t * 3] * 3); b.fromArray(P, idx[t * 3 + 1] * 3).sub(a); c.fromArray(P, idx[t * 3 + 2] * 3).sub(a); b.cross(c); // area-weighted
    for (let k = 0; k < 3; k++) { const v = vid[t * 3 + k]; nrm[v * 3] += b.x; nrm[v * 3 + 1] += b.y; nrm[v * 3 + 2] += b.z; }
  }
  for (let v = 0; v < nv; v++) { const l = Math.hypot(nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]) || 1; nrm[v * 3] /= l; nrm[v * 3 + 1] /= l; nrm[v * 3 + 2] /= l; }
  const sets: Set<number>[] = Array.from({ length: nv }, () => new Set<number>());
  for (let t = 0; t < T; t++) for (let k = 0; k < 3; k++) { const x = vid[t * 3 + k], y = vid[t * 3 + ((k + 1) % 3)]; if (x !== y) { sets[x].add(y); sets[y].add(x); } }
  // bridge small gaps between separate pieces (mirrored halves, seams that were split): link vertices that
  // almost touch, so a decal can wrap across them
  const bb = md.bbox as THREE.Box3; const eps = bb.getSize(new THREE.Vector3()).length() * 0.003;
  const cell = new Map<string, number[]>(); const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
  for (let v = 0; v < nv; v++) { const k = key(Math.floor(pos[v * 3] / eps), Math.floor(pos[v * 3 + 1] / eps), Math.floor(pos[v * 3 + 2] / eps)); const c = cell.get(k); if (c) c.push(v); else cell.set(k, [v]); }
  for (let v = 0; v < nv; v++) {
    const cx = Math.floor(pos[v * 3] / eps), cy = Math.floor(pos[v * 3 + 1] / eps), cz = Math.floor(pos[v * 3 + 2] / eps);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const c = cell.get(key(cx + dx, cy + dy, cz + dz)); if (!c) continue;
      for (const w of c) if (w > v && !sets[v].has(w) && Math.hypot(pos[v * 3] - pos[w * 3], pos[v * 3 + 1] - pos[w * 3 + 1], pos[v * 3 + 2] - pos[w * 3 + 2]) < eps) { sets[v].add(w); sets[w].add(v); }
    }
  }
  const start = new Int32Array(nv + 1); for (let v = 0; v < nv; v++) start[v + 1] = start[v] + sets[v].size;
  const nbr = new Int32Array(start[nv]); for (let v = 0; v < nv; v++) { let o = start[v]; for (const y of sets[v]) nbr[o++] = y; }
  md._graph = { pos, nrm, start, nbr, nv }; return md._graph;
}
/** Binary heap of [key, vertex]. */
class Heap { k: number[] = []; v: number[] = [];
  push(key: number, val: number) { const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val); while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; } k[i] = key; v[i] = val; }
  pop(): [number, number] | null { const k = this.k, v = this.v; if (!k.length) return null; const rk = k[0], rv = v[0]; const lk = k.pop()!, lv = v.pop()!;
    if (k.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= k.length) break; if (c + 1 < k.length && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; } k[i] = lk; v[i] = lv; } return [rk, rv]; }
}
/**
 * Surface coordinates around a point: walk outwards over the mesh (shortest paths), carrying a tangent frame
 * from vertex to vertex, so the decal bends with the surface instead of stretching (a discrete exponential map).
 */
function growCoords(c: THREE.Vector3, n: THREE.Vector3, t: THREE.Vector3, radius: number): Float32Array {
  const G = graph(); const nv = G.nv;
  const uv = new Float32Array(nv * 2).fill(1e4); const dist = new Float64Array(nv).fill(Infinity); // float64: the heap keys must compare exactly
  const e1 = new Float32Array(nv * 3); const done = new Uint8Array(nv);
  const md = M.model!; const g = md.geometry as any; const res = g.boundsTree?.closestPointToPoint(c, {});
  const { vid } = ensureAdjacency(); const heap = new Heap();
  const b0 = new THREE.Vector3().crossVectors(n, t).normalize();
  const tmp = new THREE.Vector3(), nv3 = new THREE.Vector3(), f1 = new THREE.Vector3();
  const seed = (v: number) => {
    tmp.set(G.pos[v * 3] - c.x, G.pos[v * 3 + 1] - c.y, G.pos[v * 3 + 2] - c.z);
    const d = tmp.length(); if (d >= dist[v]) return;
    dist[v] = d; uv[v * 2] = tmp.dot(t); uv[v * 2 + 1] = tmp.dot(b0);
    nv3.fromArray(G.nrm, v * 3); f1.copy(t).addScaledVector(nv3, -nv3.dot(t)); if (f1.lengthSq() < 1e-12) f1.set(1, 0, 0); f1.normalize(); f1.toArray(e1, v * 3);
    heap.push(d, v);
  };
  if (res) { const f = res.faceIndex; for (let k = 0; k < 3; k++) seed(vid[f * 3 + k]); }
  const pi = new THREE.Vector3(), pj = new THREE.Vector3(), ni = new THREE.Vector3(), nj = new THREE.Vector3(), ei = new THREE.Vector3(), ej = new THREE.Vector3(), fi = new THREE.Vector3(), d3 = new THREE.Vector3();
  for (let it = heap.pop(); it; it = heap.pop()) {
    const [dk, i] = it; if (done[i] || dk > dist[i]) continue; done[i] = 1;
    pi.fromArray(G.pos, i * 3); ni.fromArray(G.nrm, i * 3); ei.fromArray(e1, i * 3); fi.crossVectors(ni, ei);
    for (let o = G.start[i]; o < G.start[i + 1]; o++) {
      const j = G.nbr[o]; if (done[j]) continue;
      pj.fromArray(G.pos, j * 3); d3.subVectors(pj, pi); const len = d3.length(); const nd = dist[i] + len;
      if (nd > radius || nd >= dist[j]) continue;
      d3.addScaledVector(ni, -ni.dot(d3)); const pl = d3.length(); if (pl > 1e-12) d3.multiplyScalar(len / pl);
      dist[j] = nd; uv[j * 2] = uv[i * 2] + d3.dot(ei); uv[j * 2 + 1] = uv[i * 2 + 1] + d3.dot(fi);
      // carry the frame over: the right axis laid into the neighbor's tangent plane
      nj.fromArray(G.nrm, j * 3); ej.copy(ei).addScaledVector(nj, -nj.dot(ei)); if (ej.lengthSq() < 1e-12) ej.copy(ei); ej.normalize(); ej.toArray(e1, j * 3);
      heap.push(nd, j);
    }
  }
  return uv;
}
/** Per render-vertex attribute from per-welded-vertex coordinates. */
function toAttr(per: Float32Array): THREE.BufferAttribute {
  const md = M.model!; const g = md.geometry!; const idx = g.index!.array; const { vid } = ensureAdjacency();
  // x, y and a "reached" flag: triangles with an unreached corner are left out (their in-between values mean nothing)
  const n = g.attributes.position.count; const a = new Float32Array(n * 3);
  for (let k = 0; k < idx.length; k++) { const v = idx[k], w = vid[k]; const ok = per[w * 2] < 9000; a[v * 3] = ok ? per[w * 2] : 0; a[v * 3 + 1] = ok ? per[w * 2 + 1] : 0; a[v * 3 + 2] = ok ? 1 : 0; }
  return new THREE.BufferAttribute(a, 3);
}
function wrapAttr(d: Decal, hw: number, hh: number) {
  const key = [d.c.toArray(), d.n.toArray(), d.t.toArray(), hw, hh].flat().map((x) => x.toFixed(5)).join(',') + M.model!.geometry!.uuid;
  if (d._wrap?.key === key) return d._wrap.attr;
  const attr = toAttr(growCoords(d.c, d.n, d.t, Math.hypot(hw, hh) * 1.15));
  d._wrap = { key, attr }; return attr;
}
/** Coordinates along a path for text: x = distance along the curve, y = signed distance beside it. */
function pathCoords(pts: THREE.Vector3[], maxSide: number) {
  const G = graph(); const nv = G.nv; const out = new Float32Array(nv * 2).fill(1e4);
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const bb = new THREE.Box3().setFromPoints(pts).expandByScalar(maxSide);
  const p = new THREE.Vector3(), q = new THREE.Vector3(), ab = new THREE.Vector3(), nrm = new THREE.Vector3(), side = new THREE.Vector3();
  for (let v = 0; v < nv; v++) {
    p.fromArray(G.pos, v * 3); if (!bb.containsPoint(p)) continue;
    let best = Infinity, bs = 0, bseg = 0, bt = 0;
    for (let i = 1; i < pts.length; i++) {
      ab.subVectors(pts[i], pts[i - 1]); const l2 = ab.lengthSq() || 1e-12; const tt = Math.max(0, Math.min(1, q.subVectors(p, pts[i - 1]).dot(ab) / l2));
      q.copy(pts[i - 1]).addScaledVector(ab, tt); const d = q.distanceToSquared(p);
      if (d < best) { best = d; bseg = i; bt = tt; bs = cum[i - 1] + Math.sqrt(l2) * tt; }
    }
    if (Math.sqrt(best) > maxSide) continue;
    ab.subVectors(pts[bseg], pts[bseg - 1]).normalize(); q.copy(pts[bseg - 1]).lerp(pts[bseg], bt);
    nrm.fromArray(G.nrm, v * 3); side.crossVectors(nrm, ab);
    out[v * 2] = bs; out[v * 2 + 1] = side.dot(p.clone().sub(q));
  }
  return { per: out, length: cum[cum.length - 1] };
}

// ---------------------------------------------------------------- rendering
let mapRT: RT | null = null;
let decalRT: RT | null = null; let depthRT: RT | null = null; let depthFresh = false;
/** The very first projector depth can't be read in the frame it is made: every layer drawn with it is drawn once more. */
const early = new Set<Layer>();
function againAfterFirstDepth(L: Layer) {
  if (!depthFresh) return; early.add(L);
  if (early.size === 1) setTimeout(() => { depthFresh = false; for (const x of early) schedulePaths(x); early.clear(); }, 30);
}
const wrapGeo = new THREE.BufferGeometry(); const wrapMesh = new THREE.Mesh(wrapGeo, matDecal); wrapMesh.frustumCulled = false;
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
function meshWith(attr: THREE.BufferAttribute) {
  const src = uvMesh.geometry; for (const k of Object.keys(wrapGeo.attributes)) wrapGeo.deleteAttribute(k);
  for (const [k, a] of Object.entries(src.attributes)) wrapGeo.setAttribute(k, a);
  wrapGeo.setAttribute('dcoord', attr); wrapGeo.setIndex(src.index); return wrapMesh;
}
/** What the projector sees first (planar decals with occlusion). */
function projectorDepth(c: THREE.Vector3, n: THREE.Vector3, b: THREE.Vector3, hw: number, hh: number, reach: number) {
  if (!depthRT) { depthRT = makeRT(1024, 1024, { type: FLOAT_OK ? THREE.FloatType : THREE.UnsignedByteType, nearest: true, depth: true }); depthFresh = true; }
  ortho.left = -hw; ortho.right = hw; ortho.top = hh; ortho.bottom = -hh; ortho.near = 0; ortho.far = reach * 2;
  ortho.position.copy(c).addScaledVector(n, reach); ortho.up.copy(b); ortho.lookAt(c); ortho.updateProjectionMatrix(); ortho.updateMatrixWorld();
  depthMesh.matrix.identity(); depthMesh.matrixWorldNeedsUpdate = true; depthMesh.updateMatrixWorld(true);
  matDepth.uniforms.uFar.value = ortho.far; matDepth.uniforms.uRefl.value.identity();
  renderer.setRenderTarget(depthRT); renderer.setClearColor(0xffffff, 1); renderer.clear(); const hideOn = HIDE_U.uHideOn.value; HIDE_U.uHideOn.value = 0; renderer.render(depthScene, ortho); HIDE_U.uHideOn.value = hideOn; renderer.setClearColor(0x000000, 0); renderer.setRenderTarget(null);
  return depthRT;
}
/** Texels per unit of length on the model, around a point: the mesh there, or its average where that is finer. */
function texelDensity(c: THREE.Vector3): number {
  const dense = (g: THREE.BufferGeometry, t0: number, t1: number) => {
    const ix = g.index!.array, P = g.attributes.position.array, U = g.attributes.uv.array; let A = 0, B = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), o = new THREE.Vector3();
    for (let t = t0; t < t1; t++) {
      const i = ix[t * 3], j = ix[t * 3 + 1], k = ix[t * 3 + 2]; o.fromArray(P, i * 3); a.fromArray(P, j * 3).sub(o); b.fromArray(P, k * 3).sub(o); A += a.cross(b).length();
      B += Math.abs((U[j * 2] - U[i * 2]) * (U[k * 2 + 1] - U[i * 2 + 1]) - (U[k * 2] - U[i * 2]) * (U[j * 2 + 1] - U[i * 2 + 1]));
    }
    return A > 0 ? Math.sqrt(B / A) : 0;
  };
  const g = uvMesh.geometry as any, all = M.model?.geometry as any; if (!g?.index || !g.attributes?.uv) return 0;
  const avg: number = (g.userData._texels ??= dense(g, 0, g.index.count / 3)); const f = all?.boundsTree?.closestPointToPoint(c, {})?.faceIndex;
  return Math.max(avg, f === undefined || f === null ? 0 : dense(all, f, f + 1)) * RES;
}
/** How many texels the long side of a decal's picture covers (one tile of it). */
function texelsOf(d: Decal): number {
  const uv = d.proj === 'uv', t = tileOf(d), n = t.mode === 'once' ? [1, 1] : [Math.max(0.1, t.x), Math.max(0.1, t.y)];
  if (d.src.kind !== 'text' && !d.src.svg && !d.fx) return 0;   // a plain picture has the size it has
  const s = d.fx || d.src.kind === 'text' || d.src.svg ? decalSize(d, decalPicture(d)?.aspect ?? 1) : null; if (!s) return 0;
  return Math.max((uv ? s.uhw : s.hw) * 2 / n[0], (uv ? s.uhh : s.hh) * 2 / n[1]) * (uv ? RES : texelDensity(d.c));
}
/** Render one decal's coverage (+color) into `target`. Returns false while its picture loads. */
function drawDecal(d: Decal, target: RT, coverageOnly = false, px = texelsOf(d)): boolean {
  standIn = false; const pic = decalPicture(d, px); if (!pic) return false;
  const u = matDecal.uniforms; u.uPre.value = pic.tex.userData.pre ? 1 : 0; const sz = decalSize(d, pic.aspect);
  // an opacity map cuts the shape (white shows, black hides); wait for it rather than flash the uncut decal
  const om = decalMaps(d)?.opacity; const ot = om ? getTex(om.url) : null; const oa = om ? hasTransparency(om.url) : false;
  if (om && (!ot || oa === null)) return false;
  u.uHasOpa.value = ot ? (oa ? 2 : 1) : 0; u.uOpaT.value = ot;
  u.uTex.value = pic.tex; u.uUseA.value = d.fx ? 1 : { all: 2, alpha: 1, bright: 0 }[shapeOf(d)]; u.uFlipX.value = d.flipX ? 1 : 0; u.uFlipY.value = d.flipY ? 1 : 0; u.uSoft.value = Math.max(0, Math.min(1, 1 - (d.hard ?? 1))); u.uOutCov.value = coverageOnly ? 1 : 0;
  const turn = d.proj === 'uv' ? 0 : THREE.MathUtils.degToRad(d.uvRot || 0);
  if (turn) { const c = Math.cos(turn), s = Math.sin(turn), as = sz.hw / Math.max(1e-9, sz.hh), tiled = tileOf(d).mode !== 'once'; u.uTurn.value.set(c, s, as, tiled ? 1 : Math.max(Math.abs(c) + Math.abs(s) / as, Math.abs(s) * as + Math.abs(c))); }
  const tl = tileOf(d); u.uTileMode.value = tl.mode === 'repeat' ? 1 : tl.mode === 'mirror' ? 2 : 0; u.uTile.value.set(Math.max(0.1, tl.x), Math.max(0.1, tl.y)); u.uGap.value = Math.min(0.95, Math.max(0, tl.gap)); u.uStagger.value = tl.stagger || 0;
  let mesh: THREE.Mesh = uvMesh;
  if (d.proj === 'uv') { u.uProj.value = 2; u.uUV.value.set(d.uv.u, d.uv.v, sz.uhw, sz.uhh); u.uAng.value = THREE.MathUtils.degToRad(d.uv.a); }
  else {
    const b = decalB(d); u.uC.value.copy(d.c); u.uT.value.copy(d.t); u.uB.value.copy(b); u.uN.value.copy(d.n); u.uHalf.value.set(sz.hw, sz.hh);
    if (d.proj === 'wrap') { u.uProj.value = 1; mesh = meshWith(wrapAttr(d, sz.hw, sz.hh)); }
    else {
      u.uProj.value = 0; const reach = Math.max(sz.hw, sz.hh) * 2 * Math.max(0.02, d.depth); u.uDepth.value = reach; u.uCos.value = 0.02;
      u.uOcc.value = d.occlude ? 1 : 0;
      if (d.occlude) { const dt = projectorDepth(d.c, d.n, b, sz.hw, sz.hh, reach); u.uDepthT.value = dt.texture; u.uDV.value.copy(ortho.matrixWorldInverse); u.uDP.value.copy(ortho.projectionMatrix); u.uFar.value = ortho.far; }
    }
  }
  // a mirrored decal stops at the mirror plane, the decal and its painted reflection each on its own side: the two
  // halves meet in the middle (old projects' pairs too, until they are folded into one)
  const mir = (d as any).mir as { axis: number; plane: number } | undefined;
  const ax = mir ? mir.axis : (d as any).pairAxis as number | undefined; u.uCutSide.value = 0;
  if (ax !== undefined && d.proj !== 'uv' && (mir || ((d as any).pair && twinOf(d)))) {
    const plane = mir ? mir.plane : (d as any).pairPlane ?? 0; const off = d.c.getComponent(ax) - plane;
    const side = Math.abs(off) > 1e-6 * (1 + Math.abs(plane)) ? Math.sign(off) : (d as any).copy ? -1 : 1;
    u.uCut.value.set(ax === 0 ? 1 : 0, ax === 1 ? 1 : 0, ax === 2 ? 1 : 0, plane); u.uCutSide.value = side;
  }
  renderUV(matDecal, target, mesh);
  if (mesh === wrapMesh) mesh.material = matDecal;
  u.uCutSide.value = 0;
  u.uTurn.value.set(1, 0, 1, 1); u.uFlipY.value = 0; u.uTileMode.value = 0; u.uHasOpa.value = 0; u.uOpaT.value = null; u.uSoft.value = 0; // text on paths and fills use the same shader untiled and uncut
  return true;
}
/** Draw one of a decal's channel maps through its placement into `target` (false while the picture loads). */
function drawDecalMap(d: Decal, m: DecalMap, ch: Ch, target: RT, px: number): boolean {
  const tex = getTex(m.url); if (!tex) return false;
  return drawThrough(d, tex, ch === 'normal', target, px, !!m.flipG);
}
function drawThrough(d: Decal, tex: THREE.Texture, normal: boolean, target: RT, px: number, flipG = false): boolean {
  const u = matDecal.uniforms; u.uMapMode.value = normal ? 2 : 1; u.uMapT.value = tex; u.uFlipG.value = flipG ? 1 : 0;
  // written as is (not blended over the cleared target, which would darken the values at soft edges)
  matDecal.blending = THREE.NoBlending;
  try { fillRT(target, [0, 0, 0, 0]); return drawDecal(d, target, false, px); } finally { u.uMapMode.value = 0; u.uMapT.value = null; matDecal.blending = THREE.NormalBlending; }
}
function renderDecals(L: PaintLayer, holder: Partial<Record<Ch, RT>>, list: Decal[]) {
  list = withReflections(list);
  if (!decalRT || decalRT.width !== RES) { decalRT?.dispose(); decalRT = makeRT(RES, RES); }
  if (!mapRT || mapRT.width !== RES) { mapRT?.dispose(); mapRT = makeRT(RES, RES, { type: HF }); }
  // a normal texture only while some decal paints normals
  if (list.some((d) => (decalChans(d).normal?.src ?? 'off') !== 'off' || d.fx?.kind === 'embroider') && !holder.normal) { holder.normal = layerRT('normal'); fillRT(holder.normal, [0, 0, 0, 0]); }
  for (const d of list) {
    const px = texelsOf(d); if (!drawDecal(d, decalRT, false, px)) { waiting.add(L); continue; }
    if (standIn) waiting.add(L);
    const a = matDecalApply.uniforms; a.uD.value = decalRT.texture; a.uOpacity.value = d.opacity;
    // channel by channel: the picture (its colors, or its brightness between the dark and light values), one color,
    // the channel's own map, or nothing (an opacity map cuts the shape in drawDecal; decals paint no opacity)
    const chans = decalChans(d);
    // a sticker or embroidery has its own relief and roughness (a picture of its own for a channel still wins)
    const own = d.fx ? decalPicture(d, px) : undefined, detail = own?.detail;
    for (const ch of DECAL_CH) {
      const c = chans[ch];
      // embroidery's threads have normals of their own
      if (own?.normal && ch === 'normal' && c?.src !== 'map') {
        const old = holder.normal; if (!old || !drawThrough(d, own.normal, true, mapRT, px)) continue;
        const nu = layerRT('normal'); a.uOld.value = old.texture; a.uM.value = mapRT.texture; a.uUseColor.value = 0; a.uMapMode.value = 1;
        pass(matDecalApply, nu); old.dispose(); holder.normal = nu; a.uMapMode.value = 0; a.uM.value = null; continue;
      }
      if (detail && (ch === 'height' || ch === 'rough' || ch === 'metal') && c?.src !== 'map') {
        const old = holder[ch]; if (!old || !drawThrough(d, detail, false, mapRT, px)) continue;
        const nu = layerRT(ch); a.uOld.value = old.texture; a.uM.value = mapRT.texture; a.uUseColor.value = 0; a.uMapMode.value = 6; a.uLo.value = ch === 'height' ? 0 : ch === 'rough' ? 1 : 2;
        // a decal set to stand out (or sink in) keeps doing so, with its threads or creases on top
        a.uHi.value = ch === 'height' && c && c.src !== 'off' ? c.hi - 0.5 : 0;
        pass(matDecalApply, nu); old.dispose(); holder[ch] = nu; a.uMapMode.value = 0; a.uM.value = null; continue;
      }
      if (!c || c.src === 'off') continue;
      const map = c.src === 'map' ? decalMaps(d)?.[ch] : undefined;
      if (c.src === 'map' && !map) continue;
      let mode = 0; let useColor = 0;
      if (map) {
        if (!drawDecalMap(d, map, ch, mapRT, px)) { waiting.add(L); continue; }
        mode = ch === 'color' || ch === 'normal' ? 1 : 5;
      } else if (ch === 'normal') {
        // the outline as relief
        const b = matDecalBump.uniforms; b.uD.value = decalRT.texture; b.uTexel.value.set(1 / RES, 1 / RES); b.uStr.value = (c.hi || 1) * 4 * (RES / 1024); pass(matDecalBump, mapRT); mode = 1;
      } else if (ch === 'color') useColor = c.src === 'pic' ? 1 : 0;
      else mode = 4;
      if (ch === 'normal' && !holder.normal) { holder.normal = layerRT('normal'); fillRT(holder.normal, [0, 0, 0, 0]); }
      const old = holder[ch]!; if (!old) continue; const nu = layerRT(ch);
      a.uOld.value = old.texture; a.uVal.value.fromArray(ch === 'color' ? chValue('color', { v: c.color || '#ffffff' }) : ch === 'normal' ? [0.5, 0.5, 1, 1] : [c.hi, c.hi, c.hi, 1]);
      a.uUseColor.value = useColor; a.uLo.value = c.lo; a.uHi.value = c.hi;
      a.uMapMode.value = mode; a.uM.value = mode && mode !== 4 ? mapRT.texture : null;
      pass(matDecalApply, nu); old.dispose(); holder[ch] = nu;
      a.uMapMode.value = 0; a.uM.value = null;
    }
  }
  // the very first projector depth render is not ready to sample in the same frame: paint once more
  againAfterFirstDepth(L);
}
decalHooks.render = renderDecals as any;
/** Decals in a mask: gray value (mval) where they cover, like brush strokes on the mask. */
function renderMaskDecals(L: Layer, target: RT, list: Decal[]) {
  list = withReflections(list);
  if (!decalRT || decalRT.width !== RES) { decalRT?.dispose(); decalRT = makeRT(RES, RES); }
  for (const d of list) {
    if (!drawDecal(d, decalRT, true)) { waiting.add(L); continue; }
    if (standIn) waiting.add(L);
    const v = d.mval ?? 1; const nu = layerRT('mask'); const u = matCommit.uniforms;
    u.uStroke.value = decalRT.texture; u.uOpacity.value = d.opacity; u.uMode.value = 0; u.uOld.value = target.texture; u.uVal.value.set(v, v, v, 1);
    pass(matCommit, nu); copyInto(nu, target); nu.dispose();
  }
  againAfterFirstDepth(L);
}
decalHooks.renderMask = renderMaskDecals as any;

/** Coverage that joins coverage already there (the path's outline): the larger value wins. Plain alpha blending
 *  lightened the outline where the fill's soft edge lay over it, leaving a thin gap. */
function maxCoverage(fn: () => void) {
  matDecal.blending = THREE.CustomBlending; matDecal.blendEquation = THREE.MaxEquation; matDecal.blendEquationAlpha = THREE.MaxEquation; matDecal.needsUpdate = true;
  try { fn(); } finally { matDecal.blending = THREE.NormalBlending; matDecal.needsUpdate = true; }
}
/** Text along a path: coverage into the stroke texture, committed with the path's material. */
pathHooks2.text = (_L: PaintLayer, ps: PathStroke, target: RT) => {
  const st: TextStyle = (ps as any).text; if (!st) return;
  const pts = pathCurve(ps.anchors, ps.opts.closed); if (pts.length < 2) return;
  // its own size (not the brush's): letter height in % of the model's size; paths from before keep the brush's
  const pic = textTexture(st); const diag = M.model?.bbox ? M.model.bbox.getSize(new THREE.Vector3()).length() : 1;
  let H = st.size != null ? (st.size / 100) * diag : ps.radius * 2;
  // and it stays on the path: shrunk to fit its length when it would run off the end
  let len = 0; for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]);
  if (st.fit !== false && H * pic.aspect > len * 0.98) H = (len * 0.98) / Math.max(1e-6, pic.aspect);
  const Lt = H * pic.aspect, big = textTexture(st, Math.max(Lt, H) * texelDensity(pts[pts.length >> 1]));
  // laid along the curve texel by texel, so it bends with the path (not a flat projection)
  const total = len; const off = st.offset ?? 0;
  let s0 = st.align === 'left' ? Lt / 2 + off * total : st.align === 'right' ? total - Lt / 2 - off * total : total / 2 + off * total;
  if (st.fit !== false) s0 = Math.min(Math.max(s0, Lt / 2), Math.max(Lt / 2, total - Lt / 2));   // shifting along never pushes it off the ends
  drawStrip(pts, !!ps.opts.closed, target, { width: H, mode: 0, s0, len: Lt, orient: st.flip ? 1 : 0, flip: false, useAlpha: true, tex: big.tex });
};

/** Filled inside of a closed path: the outline is flattened onto its best plane, drawn as a shape and projected back. */
pathHooks2.fill = (L, ps: PathStroke, target: RT) => {
  const pts = pathCurve(ps.anchors, true); if (pts.length < 3) return;
  const c = new THREE.Vector3(); pts.forEach((p) => c.add(p)); c.multiplyScalar(1 / pts.length);
  const n = new THREE.Vector3(); ps.anchors.forEach((a) => n.add(a.n)); if (n.lengthSq() < 1e-10) n.set(0, 0, 1); n.normalize();
  const t = new THREE.Vector3(1, 0, 0); if (Math.abs(t.dot(n)) > 0.9) t.set(0, 1, 0); t.addScaledVector(n, -t.dot(n)).normalize();
  const b = new THREE.Vector3().crossVectors(n, t);
  const xy = pts.map((p) => { const d = p.clone().sub(c); return [d.dot(t), d.dot(b), d.dot(n)]; });
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z = 0;
  for (const [x, y, zz] of xy) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z = Math.max(z, Math.abs(zz)); }
  const hw = Math.max(1e-6, (x1 - x0) / 2), hh = Math.max(1e-6, (y1 - y0) / 2), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const W = 1024, H = Math.max(16, Math.min(2048, Math.round((W * hh) / hw)));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d')!;
  g.fillStyle = '#fff'; g.beginPath();
  xy.forEach(([x, y], i) => { const px = ((x - x0) / (x1 - x0 || 1)) * W, py = (1 - (y - y0) / (y1 - y0 || 1)) * H; if (i) g.lineTo(px, py); else g.moveTo(px, py); });
  g.closePath(); g.fill();
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.NoColorSpace;
  const center = c.clone().addScaledVector(t, cx).addScaledVector(b, cy); const reach = z + Math.max(hw, hh) * 0.6;
  const u = matDecal.uniforms;
  u.uProj.value = 0; u.uC.value.copy(center); u.uT.value.copy(t); u.uB.value.copy(b); u.uN.value.copy(n); u.uHalf.value.set(hw, hh);
  u.uDepth.value = reach; u.uCos.value = 0.02; u.uTex.value = tex; u.uPre.value = 0; u.uUseA.value = 1; u.uFlipX.value = 0; u.uFlipY.value = 0; u.uOutCov.value = 1; u.uOcc.value = 1;
  const dt = projectorDepth(center, n, b, hw, hh, reach); u.uDepthT.value = dt.texture; u.uDV.value.copy(ortho.matrixWorldInverse); u.uDP.value.copy(ortho.projectionMatrix); u.uFar.value = ortho.far;
  maxCoverage(() => renderUV(matDecal, target, uvMesh, true));
  tex.dispose();
  againAfterFirstDepth(L);
};

// ---------------------------------------------------------------- data, selection, history
export function cloneDecal(d: Decal): Decal { return { ...d, id: uid(), c: d.c.clone(), n: d.n.clone(), t: d.t.clone(), uv: { ...d.uv }, ch: JSON.parse(JSON.stringify(d.ch)), src: JSON.parse(JSON.stringify(d.src)), tile: d.tile ? { ...d.tile } : undefined, fx: d.fx ? JSON.parse(JSON.stringify(d.fx)) : undefined, _wrap: undefined }; }
export function decalJSON(d: Decal) { const { _wrap, ...o } = d; void _wrap; return { ...o, c: d.c.toArray(), n: d.n.toArray(), t: d.t.toArray() }; }
export function decalFromJSON(o: any): Decal {
  return { ...o, id: uid(), c: new THREE.Vector3().fromArray(o.c), n: new THREE.Vector3().fromArray(o.n), t: new THREE.Vector3().fromArray(o.t), uv: { ...o.uv }, ch: o.ch, src: o.src, maps: undefined,
    // decals saved with one set of maps (before image and text had their own) keep them for their kind
    mapsBy: o.mapsBy ? JSON.parse(JSON.stringify(o.mapsBy)) : o.maps ? { [o.src?.kind || 'image']: JSON.parse(JSON.stringify(o.maps)) } : undefined } as Decal;
}
const snapOf = (d: Decal) => JSON.stringify(decalJSON(d));

// ---------------------------------------------------------------- decals in smart materials (to reuse on other models)
const libUrlOf = (rel: string) => '/lib/' + rel.split('/').map(encodeURIComponent).join('/');
/** A decal for a smart material: where it sits as a share of the model's box, its turn and its size as a share of the
 *  model, so it lands on the same spot of another model. Pictures from the PC (kept inside one project) are left out:
 *  null when the decal's own picture is one of those. */
export function decalToSmart(d: Decal, skipped: string[]): any | null {
  const md = M.model; if (!md?.bbox) return null;
  if (d.src.kind === 'image' && (d.src.embedKey || !d.src.rel)) { skipped.push(`${d.name} (picture from a file)`); return null; }
  const bb = md.bbox; const size = bb.getSize(new THREE.Vector3()); const diag = size.length() || 1;
  const { _wrap, c, n, t, id, ...o } = d as any; void _wrap; void c; void n; void t; void id;
  const out: any = JSON.parse(JSON.stringify(o));
  if (out.src?.url) delete out.src.url;
  for (const maps of Object.values<any>(out.mapsBy || {})) for (const [k, m] of Object.entries<any>(maps || {})) { if (!m) continue; if (m.embedKey || !m.rel) { delete maps[k]; skipped.push(`${d.name} · ${k} map from a file`); } else delete m.url; }
  out.rel = [0, 1, 2].map((i) => +((d.c.getComponent(i) - bb.min.getComponent(i)) / (size.getComponent(i) || 1)).toFixed(5));
  out.angle = angleOf(d); out.wRel = d.w / diag; out.hRel = d.h / diag;
  return out;
}
/** Back from a smart material: on the surface closest to the same spot of this model, turned and sized the same way.
 *  Mirrored pairs keep their link (with fresh keys from `pairs`). */
export function decalFromSmart(o: any, pairs: Map<string, string>): Decal | null {
  const md = M.model; if (!md?.bbox) return null;
  const bb = md.bbox; const size = bb.getSize(new THREE.Vector3()); const diag = size.length() || 1;
  const p = new THREE.Vector3(...[0, 1, 2].map((i) => bb.min.getComponent(i) + (o.rel?.[i] ?? 0.5) * size.getComponent(i)) as [number, number, number]);
  const g = md.geometry as any; const res = g.boundsTree?.closestPointToPoint(p, {});
  let c = p, n = new THREE.Vector3(0, 0, 1);
  if (res) {
    c = (res.point as THREE.Vector3).clone();
    const idx = g.index.array, P = g.attributes.position; const f = res.faceIndex;
    const a = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3]), b = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3 + 1]), cc = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3 + 2]);
    n = b.sub(a).cross(cc.sub(a)).normalize();
  }
  const src = JSON.parse(JSON.stringify(o.src || { kind: 'text', text: defaultText() }));
  if (src.rel) src.url = libUrlOf(src.rel);
  const mapsBy = o.mapsBy ? JSON.parse(JSON.stringify(o.mapsBy)) : undefined;
  for (const maps of Object.values<any>(mapsBy || {})) for (const m of Object.values<any>(maps || {})) if (m?.rel) m.url = libUrlOf(m.rel);
  const { rel, angle, wRel, hRel, pair, ...rest } = o; void rel;
  const d = { ...rest, id: uid(), src, mapsBy, c, n, t: refAxis(n), w: (wRel ?? 0.18) * diag, h: (hRel ?? wRel ?? 0.18) * diag, uv: { ...(o.uv || { u: 0.5, v: 0.5, w: 0.2, h: 0.2, a: 0 }) }, _wrap: undefined } as Decal;
  setAngle(d, angle || 0);
  if (pair) { if (!pairs.has(pair)) pairs.set(pair, 'p' + uid()); (d as any).pair = pairs.get(pair); }
  // a mirrored pair mirrors across this model's middle
  if (rest.pairAxis !== undefined) (d as any).pairPlane = bb.getCenter(new THREE.Vector3()).getComponent(rest.pairAxis);
  return d;
}
function restore(d: Decal, json: string) { if (!json) return; const o = JSON.parse(json); const id = d.id;
  for (const k of Object.keys(d)) if (!(k in o) && k !== '_wrap') delete (d as any)[k];   // what it didn't have yet goes away again
  Object.assign(d, decalFromJSON(o), { id }); d._wrap = undefined; }
export const decalOwner = (d: Decal): Layer | undefined => decalHomeOf(d)?.L;

/** Select a decal without telling anyone (the layer's Properties showing its decal layer's decal). */
export function selectDecalQuiet(d: Decal | null) { if (DEC.sel === d) return; commitDecalEdit(); DEC.sel = d; DEC.layer = d ? decalOwner(d) || null : null; requestRender(); }
export function selectDecal(d: Decal | null) {
  if (S.tool === 'decal') { if (!pick.tool) bus.emit('layer-props'); pickTool(); }
  if (DEC.sel === d) return;
  commitDecalEdit();
  DEC.sel = d; DEC.layer = d ? decalOwner(d) || null : null;
  bus.emit('decal-sel'); bus.emit('layer-props'); requestRender();
}
decalHooks2.deselect = (ds: any[]) => { if (DEC.sel && ds.includes(DEC.sel)) selectDecal(null); };
bus.on('texset-switch', () => selectDecal(null));
bus.on('project', () => { DEC.sel = null; DEC.layer = null; });
bus.on('layers', () => { if (DEC.sel && !decalOwner(DEC.sel)) { DEC.sel = null; DEC.layer = null; bus.emit('decal-sel'); } });

/** Each new decal gets a paint layer of its own (like Substance's projections), named after it and placed above the
 *  selected layer: the layer's blend, opacity, mask and visibility then work on that one decal. Marked as made for
 *  a decal, so deleting its last decal removes the layer too. */
export function newDecalLayer(name: string, insert = true): PaintLayer {
  const P = newPaintLayer(name); (P as any).decalLayer = true; (P as any).autoName = name; if (insert) insertLayer(P, undefined, 'new decal layer'); return P;
}
/** Painting on a decal layer: onto the paint layer that sits on it (just above, marked as its sub-layer), made the
 *  first time. The decal itself is never painted over. */
decalPaintHook.fn = (L: Layer) => {
  const list = findLayer(L.id)?.list; if (!list) return false; const i = list.indexOf(L);
  const above = list[i + 1];
  if (above && above.type === 'paint' && (above as any).decalSub) { selectLayerHook(above); return true; }
  const P = newPaintLayer(`${L.name} · paint`); (P as any).decalSub = true;
  insertLayer(P, { list, index: i + 1 }, 'paint on the decal');
  toast(`Painting on “${L.name}” goes onto its own paint layer above it (the decal stays as it is)`, 'ok');
  return true;
};
const selectLayerHook = (L: Layer) => { S.active = L.id; S.target = 'content'; S.effect = null; multiHooks.selectOnly(L.id); bus.emit('layers'); bus.emit('layer-props'); };
/** A decal layer is named after its decal and follows it (a text decal's wording) until you rename the layer. */
function syncDecalLayerNames() {
  let changed = false;
  for (const L of allLayers()) {
    if (!isDecalLayer(L)) continue; const A = L as any; const d = layerDecals(L)[0];
    if (!d || A.autoName === undefined || L.name !== A.autoName || d.name === L.name) continue;
    L.name = A.autoName = d.name; changed = true;
  }
  if (changed) bus.emit('layers');
}
bus.on('layer-props', syncDecalLayerNames);
/** Move a decal to another paint layer (null: a new layer of its own). A decal layer left empty goes too (one undo step). */
export function moveDecalTo(d: Decal, to: Layer | null) {
  const from = decalHomeOf(d); if (!from || from.e || from.L === to) return;
  beginGroup();
  const T = to || newDecalLayer(d.name);
  const list = ((T as any).decals ||= []) as Decal[]; const i = from.list.indexOf(d);
  const doIt = () => { const j = from.list.indexOf(d); if (j >= 0) from.list.splice(j, 1); if (!list.includes(d)) list.push(d); schedulePaths(from.L); schedulePaths(T); DEC.sel = d; DEC.layer = T; bus.emit('decal-sel'); bus.emit('layers'); bus.emit('layer-props'); };
  const undoIt = () => { const j = list.indexOf(d); if (j >= 0) list.splice(j, 1); if (!from.list.includes(d)) from.list.splice(Math.min(i, from.list.length), 0, d); schedulePaths(from.L); schedulePaths(T); bus.emit('decal-sel'); bus.emit('layers'); bus.emit('layer-props'); };
  doIt(); pushHistory(structEntry('move decal to layer', doIt, undoIt));
  if (isDecalLayer(from.L) && !layerDecals(from.L as PaintLayer).length && !(from.L as PaintLayer).paths?.length) deleteLayer(from.L);
  endGroup('move decal to layer');
}
/** A layer that only exists for its decal(s). */
export const isDecalLayer = (L: Layer | null | undefined) => !!L && L.type === 'paint' && !!(L as any).decalLayer;
/** Every decal on the paint layers of the current texture set, with its layer (for picking any decal by clicking it). */
export function allContentDecals(): { L: Layer; d: Decal }[] {
  const out: { L: Layer; d: Decal }[] = [];
  for (const L of allLayers()) if (L.type === 'paint' && L.visible) for (const d of layerDecals(L)) if (d.visible) out.push({ L, d });
  return out;
}

/** Add a decal to a paint layer, or to `list` (a mask's decals) on layer L (one undo step). */
export function addDecal(L: Layer, d: Decal, list: Decal[] = ((L as any).decals ||= [])) {
  const doIt = () => { if (!list.includes(d)) list.push(d); schedulePaths(L); DEC.sel = d; DEC.layer = L; bus.emit('decal-sel'); bus.emit('layer-props'); };
  const undoIt = () => { const i = list.indexOf(d); if (i >= 0) list.splice(i, 1); if (DEC.sel === d) { DEC.sel = null; DEC.layer = null; } schedulePaths(L); bus.emit('decal-sel'); bus.emit('layer-props'); };
  doIt(); pushHistory(structEntry('add decal', doIt, undoIt));
}
/** A copy of a decal beside it: on a layer of its own when the decal has one, else in the same layer or mask (one undo step). */
export function duplicateDecal(d: Decal) {
  const home = decalHomeOf(d); if (!home) return;
  const c = cloneDecal(d); delete (c as any).pair; delete (c as any).twin; c.name = d.name.replace(/( copy( \d+)?)?$/, '') + ' copy';
  if (d.proj === 'uv') c.uv.u = Math.min(1, c.uv.u + Math.max(0.02, c.uv.w * 0.2)); else c.c.addScaledVector(d.t, Math.max(d.w * 0.25, 0.01));
  beginGroup();
  if (home.e || !isDecalLayer(home.L)) addDecal(home.L, c, home.list);
  else { const T = newDecalLayer(c.name); addDecal(T, c); }
  endGroup('duplicate decal'); bus.emit('layers');
}
/** The frame back to the picture's own proportions. */
export function fitDecalToPicture(d: Decal) { if (d.keepAspect) return; decalEdit(d, 'fit decal to its picture'); d.keepAspect = true; if (d.proj === 'uv') d.uv.h = d.uv.w; commitDecalEdit(); bus.emit('decal-sel'); bus.emit('decal-moved'); bus.emit('layer-props'); }
export function deleteDecal(d: Decal) {
  // a mirrored pair goes together: deleting either one removes both (one undo step)
  const k = (d as any).pair; const all = [d];
  if (k) for (const L of allLayers()) for (const list of [((L as any).decals as Decal[]) || [], ...(L.mask?.effects || []).map((e) => ((e as any).decals as Decal[]) || [])])
    for (const x of list) if (x !== d && (x as any).pair === k) all.push(x);
  const items = all.map((x) => { const home = decalHomeOf(x); return home ? { x, L: home.L, list: home.list, i: home.list.indexOf(x) } : null; }).filter(Boolean) as { x: Decal; L: Layer; list: Decal[]; i: number }[];
  if (!items.length) return;
  const doIt = () => {
    for (const it of items) { const j = it.list.indexOf(it.x); if (j >= 0) it.list.splice(j, 1); if (DEC.sel === it.x) { DEC.sel = null; DEC.layer = null; } schedulePaths(it.L); }
    bus.emit('decal-sel'); bus.emit('layer-props');
  };
  const undoIt = () => { for (const it of [...items].reverse()) { it.list.splice(Math.min(it.i, it.list.length), 0, it.x); schedulePaths(it.L); } bus.emit('decal-sel'); bus.emit('layer-props'); };
  // a layer made for these decals goes with them when nothing else is left on it (one undo step)
  const owners = [...new Set(items.filter((it) => isDecalLayer(it.L) && it.list === layerDecals(it.L as PaintLayer)).map((it) => it.L))];
  const empty = owners.filter((L) => layerDecals(L as PaintLayer).every((x) => items.some((it) => it.x === x)) && !(L as PaintLayer).paths?.length);
  if (empty.length) beginGroup();
  doIt(); pushHistory(structEntry(items.length > 1 ? 'delete mirrored decals' : 'delete decal', doIt, undoIt));
  if (empty.length) { for (const L of empty) deleteLayer(L); endGroup(items.length > 1 ? 'delete mirrored decals' : 'delete decal'); }
}
// parameter edits: consecutive changes within a moment become one undo step
let pend: { d: Decal; before: string; label: string; timer: any; tw: Decal | null; twBefore: string } | null = null;
/** True while a decal is being dragged in the viewport: the undo step is closed on release, not by a timer. */
export const decalDrag = { on: false };
export function decalEdit(d: Decal, label = 'edit decal') {
  if (pend && pend.d !== d) commitDecalEdit();
  if (!pend) { const tw = twinOf(d); pend = { d, before: snapOf(d), label, timer: 0, tw, twBefore: tw ? snapOf(tw) : '' }; }
  clearTimeout(pend.timer); if (!decalDrag.on) pend.timer = setTimeout(commitDecalEdit, 700);
  d._wrap = d._wrap && d.proj === 'wrap' ? d._wrap : undefined;
  const L = decalOwner(d); if (L) schedulePaths(L);
  S.dirty = true;
  queueMicrotask(() => syncTwin(d)); // after the caller has made its change
}
/** Keep a mirrored copy in step with its original. */
export function syncTwin(d: Decal) {
  const tw = twinOf(d); const ax = (d as any).pairAxis; if (!tw || ax === undefined) return;
  mirrorInto(d, tw, ax, (d as any).pairPlane ?? 0); (tw as any).pairAxis = ax; (tw as any).pairPlane = (d as any).pairPlane;
  const L = decalOwner(tw); if (L) schedulePaths(L);
}
export function commitDecalEdit() {
  if (!pend) return; const { d, before, label, tw, twBefore } = pend; clearTimeout(pend.timer); pend = null;
  syncTwin(d);
  const after = snapOf(d); if (after === before) return;
  const twAfter = tw ? snapOf(tw) : '';
  const L = decalOwner(d); const TL = tw ? decalOwner(tw) : null;
  const put = (a: string, b: string) => { restore(d, a); if (tw) restore(tw, b); if (L) schedulePaths(L); if (TL) schedulePaths(TL); bus.emit('decal-sel'); bus.emit('layer-props'); };
  pushHistory(structEntry(label, () => put(after, twAfter), () => put(before, twBefore)));
}
export function toggleDecalVisible(d: Decal) {
  const L = decalOwner(d); const flip = () => { d.visible = !d.visible; if (L) schedulePaths(L); bus.emit('layer-props'); };
  flip(); pushHistory(structEntry(d.visible ? 'show decal' : 'hide decal', flip, flip));
}
/** A new decal from the current settings, centered at a surface point (3D) or a UV point (2D). */
export function makeDecal(at: { local?: THREE.Vector3; n?: THREE.Vector3; uv?: { u: number; v: number } }, camUp: THREE.Vector3): Decal {
  const D = DEC.def; const md = M.model!; const diag = md.bbox!.getSize(new THREE.Vector3()).length();
  const n = (at.n || new THREE.Vector3(0, 0, 1)).clone().normalize();
  // right axis: camera "up" projected into the surface, turned a quarter
  const up = camUp.clone().addScaledVector(n, -camUp.dot(n)); if (up.lengthSq() < 1e-8) up.set(0, 1, 0).addScaledVector(n, -n.y); up.normalize();
  const t = new THREE.Vector3().crossVectors(up, n).normalize();
  const w = diag * D.size; const nm = D.src.kind === 'text' ? (D.src.text?.text || 'Text').split('\n')[0].slice(0, 24) : D.src.name || 'Decal';
  return {
    id: uid(), name: nm, visible: true, src: JSON.parse(JSON.stringify(D.src)), proj: at.uv ? 'uv' : D.proj === 'uv' ? 'planar' : D.proj,
    c: (at.local || new THREE.Vector3()).clone(), n, t, w, h: w,
    uv: { u: at.uv?.u ?? 0.5, v: at.uv?.v ?? 0.5, w: D.size * 1.2, h: D.size * 1.2, a: 0 },
    depth: D.depth, hard: D.hard, occlude: D.occlude, opacity: D.opacity, flipX: D.flipX, flipY: D.flipY || undefined, keepAspect: D.keepAspect, fx: D.fx ? JSON.parse(JSON.stringify(D.fx)) : undefined,
    ch: JSON.parse(JSON.stringify(DEC.once?.ch || S.ch)), useImageColor: DEC.once?.useImageColor ?? D.useImageColor, tile: D.tile ? { ...D.tile } : undefined,
    // shows right away: a picture as a sticker (its colors and its own surface), text as paint (its colors only);
    // a picture dropped as one channel keeps that channel (worked out from `once`)
    ...(DEC.once ? {} : DEC.kit && D.src.kind === 'image' ? { chs: JSON.parse(JSON.stringify(DEC.kit.chs)), mapsBy: JSON.parse(JSON.stringify(DEC.kit.mapsBy)) } : { chs: DECAL_STYLES.paint.chans() }),
    ...(DEC.once ? { fullShape: DEC.once.fullShape, mapsBy: DEC.once.mapsBy ? JSON.parse(JSON.stringify(DEC.once.mapsBy)) : undefined, ...(DEC.once.name ? { name: DEC.once.name } : {}) } : {}),
  };
}
export const _dbg = { pic: (d: Decal, detail = false) => (decalPicture(d) ? lastFxPixels(detail) : null), text: (st: TextStyle) => textCanvas(st).toDataURL(), move: (d: Decal, L: Layer | null) => moveDecalTo(d, L), opa: (url: string) => [transp.get(url), !!getTex(url)], grow: growCoords, graph, depth: () => depthRT, ortho, cover: (d: Decal) => { const rt = makeRT(256, 256); drawDecal(d, rt, true); const px = new Uint8Array(256 * 256 * 4); renderer.readRenderTargetPixels(rt, 0, 0, 256, 256, px); let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i] > 0) n++; rt.dispose(); return n; }, mat: matDecal };

// ---------------------------------------------------------------- orientation that does not drift
/** The decal's "right" direction at zero rotation: model up laid into the surface, turned a quarter. */
export function refAxis(n: THREE.Vector3) { const up = new THREE.Vector3(0, 1, 0); if (Math.abs(up.dot(n)) > 0.95) up.set(0, 0, 1); up.addScaledVector(n, -up.dot(n)).normalize(); return new THREE.Vector3().crossVectors(up, n).normalize(); }
/** Rotation of a 3D decal against the model's up direction, in degrees. */
export function angleOf(d: Decal) { const t0 = refAxis(d.n); const b0 = new THREE.Vector3().crossVectors(d.n, t0); return THREE.MathUtils.radToDeg(Math.atan2(d.t.dot(b0), d.t.dot(t0))); }
export function setAngle(d: Decal, deg: number) { const t0 = refAxis(d.n); const b0 = new THREE.Vector3().crossVectors(d.n, t0); const a = THREE.MathUtils.degToRad(deg); d.t.copy(t0.multiplyScalar(Math.cos(a)).addScaledVector(b0, Math.sin(a))).normalize(); }

/** A 3D decal's rotation about X, Y and Z in degrees: Z spins it on the surface, X tilts it, Y turns it round the model. */
export function rotationOf(d: Decal): [number, number, number] {
  const e = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(d.t.clone().normalize(), decalB(d), d.n.clone().normalize()), 'YXZ');
  return [e.x, e.y, e.z].map((v) => +THREE.MathUtils.radToDeg(v).toFixed(3)) as [number, number, number];
}
export function setRotation(d: Decal, deg: [number, number, number]) {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...(deg.map(THREE.MathUtils.degToRad) as [number, number, number]), 'YXZ')); const b = new THREE.Vector3(); m.extractBasis(d.t, b, d.n); d._wrap = undefined;
}

// ---------------------------------------------------------------- mirrored twins (symmetry)
/** Mirror a decal across the symmetry plane on an axis; the copy keeps reading the right way round. */
export function mirrorInto(src: Decal, dst: Decal, axis: number, plane: number) {
  const m = (v: THREE.Vector3, point: boolean) => { const o = v.clone(); const c = o.getComponent(axis); o.setComponent(axis, point ? 2 * plane - c : -c); return o; };
  const { _wrap, id, name, pair, c, n, t, copy, ...rest } = src as any; void _wrap; void id; void name; void pair; void c; void n; void t; void copy;
  Object.assign(dst, JSON.parse(JSON.stringify({ ...rest, uv: src.uv })));
  dst.c = m(src.c, true); dst.n = m(src.n, false).normalize(); dst.t = m(src.t, false).negate().normalize(); dst._wrap = undefined;
}
// Like Substance: a decal placed with symmetry on is ONE decal that also paints its reflection. The reflection is
// drawn into the same layer but is not a decal of its own: it cannot be selected or edited, it follows the decal.
const ghosts = new WeakMap<Decal, Decal>();
/** The reflection of a mirrored decal, made fresh from it (not part of any list). */
export function reflectionOf(d: Decal): Decal | null {
  const m = (d as any).mir as { axis: number; plane: number } | undefined; if (!m || d.proj === 'uv') return null;
  let g = ghosts.get(d); if (!g) { g = { ...d, c: d.c.clone(), n: d.n.clone(), t: d.t.clone() } as Decal; ghosts.set(d, g); }
  mirrorInto(d, g, m.axis, m.plane);
  delete (g as any).mir; (g as any).copy = true; (g as any).mir = { ...m }; (g as any).ghost = true; (g as any).id = -Math.abs(d.id as any) - 1e9; g.name = d.name + ' (mirror)';
  return g;
}
/** A list as it paints: mirrored decals followed by their reflections. Pairs from older projects (two decals kept in
 *  step) are folded into one mirrored decal first. */
function withReflections(list: Decal[]): Decal[] {
  if (list.some((d) => (d as any).pair)) foldPairs(list);
  if (!list.some((d) => (d as any).mir)) return list;
  const out: Decal[] = [];
  for (const d of list) { out.push(d); const g = d.visible === false ? null : reflectionOf(d); if (g) out.push(g); }
  return out;
}
/** Old mirrored pairs → the original with `mir`, the copy removed (data upgrade, no undo step). */
export function foldPairs(list: Decal[]) {
  const isCopy = (x: Decal) => !!(x as any).copy || / \(mirror\)$/.test(x.name);
  for (const d of [...list]) {
    const k = (d as any).pair; if (!k || !list.includes(d)) continue;
    const tw = list.find((x) => x !== d && (x as any).pair === k);
    const ax = (d as any).pairAxis, plane = (d as any).pairPlane ?? 0;
    if (tw && ax !== undefined) {
      const copy = isCopy(tw) && !isCopy(d) ? tw : isCopy(d) && !isCopy(tw) ? d : list.indexOf(tw) > list.indexOf(d) ? tw : d;
      const keep = copy === d ? tw : d;
      list.splice(list.indexOf(copy), 1); if (DEC.sel === copy) DEC.sel = keep;
      (keep as any).mir = { axis: ax, plane };
      for (const x of [keep, copy]) { delete (x as any).pair; delete (x as any).pairAxis; delete (x as any).pairPlane; delete (x as any).copy; }
    } else { delete (d as any).pair; delete (d as any).pairAxis; delete (d as any).pairPlane; }
  }
}
/** The mirror plane across an axis, where the symmetry settings put it. */
export function mirrorPlane(axis: number): number {
  const bb = M.model!.bbox!; return bb.getCenter(new THREE.Vector3()).getComponent(axis) + S.sym.off[axis] * bb.getSize(new THREE.Vector3()).getComponent(axis) * 0.5;
}
/** The selected layer's decals that have no mirrored copy (2D ones can't have one), and those that have. */
export const unmirroredDecals = (): Decal[] => { const home = currentDecalHome(); if (!home) return []; foldPairs(home.list); return home.list.filter((d) => d.proj !== 'uv' && !(d as any).mir); };
export const mirroredDecals = (axis: number | null): Decal[] => { const home = currentDecalHome(); if (!home) return []; foldPairs(home.list); return home.list.filter((d) => (d as any).mir && (axis === null || (d as any).mir.axis === axis)); };
/** Symmetry switched on (or a mirror axis added) with a layer selected: its decals that are not mirrored yet start
 *  painting their reflection too (one undo step). Returns how many. */
export function mirrorUnpaired(axis: number): number {
  const home = currentDecalHome(); const md = M.model; if (!home || !md?.bbox) return 0;
  const lone = unmirroredDecals(); if (!lone.length) return 0;
  const plane = mirrorPlane(axis);
  const doIt = () => { for (const d of lone) (d as any).mir = { axis, plane }; schedulePaths(home.L); bus.emit('decal-sel'); bus.emit('layer-props'); };
  const undoIt = () => { for (const d of lone) delete (d as any).mir; schedulePaths(home.L); bus.emit('decal-sel'); bus.emit('layer-props'); };
  doIt(); pushHistory(structEntry(lone.length === 1 ? 'mirror decal' : `mirror ${lone.length} decals`, doIt, undoIt));
  bus.emit('layers');
  return lone.length;
}
/** Symmetry switched off (or a mirror axis taken away) with a layer selected: its decals stop painting their
 *  reflection (one undo step). `axis` null: every one. Returns how many. */
export function unmirrorDecals(axis: number | null): number {
  const home = currentDecalHome(); if (!home) return 0;
  const hit = mirroredDecals(axis);
  if (!hit.length) return 0;
  const was = hit.map((d) => ({ ...(d as any).mir }));
  const doIt = () => { for (const d of hit) delete (d as any).mir; schedulePaths(home.L); bus.emit('decal-sel'); bus.emit('layer-props'); };
  const undoIt = () => { hit.forEach((d, i) => { (d as any).mir = { ...was[i] }; }); schedulePaths(home.L); bus.emit('decal-sel'); bus.emit('layer-props'); };
  doIt(); pushHistory(structEntry(hit.length === 1 ? 'remove decal mirror' : 'remove decal mirrors', doIt, undoIt));
  return hit.length;
}
/** The other decal of a mirrored pair. */
export function twinOf(d: Decal): Decal | null {
  const k = (d as any).pair; if (!k) return null;
  for (const L of allLayers()) for (const list of [((L as any).decals as Decal[]) || [], ...(L.mask?.effects || []).map((e) => ((e as any).decals as Decal[]) || [])])
    for (const x of list) if (x !== d && (x as any).pair === k) return x;
  return null;
}
