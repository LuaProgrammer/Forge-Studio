// Typography beyond what the canvas does (Illustrator's OpenType and Character panels): OpenType features (ligatures,
// stylistic sets, figures, fractions…) and variable-font axes. Text that uses any of them is shaped by HarfBuzz
// (harfbuzzjs) from the font file itself and drawn as the real glyph outlines; other text stays with the canvas's
// own text drawing. Case, kerning, small caps and word spacing work either way.
//
// Font files come through `typeHooks.load` (set by the app: the Windows font folders in the exe, Local Font Access
// in a browser). Faces load in the background; until one is ready the text is drawn by the canvas, and
// `typeHooks.ready` lets the app redraw once it is.
import type { PathData, SubPath, TextNode } from '../model/types';

type HBModule = typeof import('harfbuzzjs');
type HBFace = InstanceType<HBModule['Face']>;
type HBFont = InstanceType<HBModule['Font']>;

export interface AxisInfo { tag: string; name: string; min: number; max: number; def: number }
export interface FeatureInfo { tag: string; name: string }
export interface FaceInfo {
  family: string; style: string;
  upem: number;
  axes: AxisInfo[];
  /** The GSUB / GPOS features the font has. */
  features: FeatureInfo[];
  /** The characters it has glyphs for. */
  unicodes: () => number[];
}
interface Face { info: FaceInfo; face: HBFace; fonts: Map<string, HBFont>; glyphs: Map<string, Float64Array> }

export const typeHooks: {
  /** A font file for a family at a weight / slant: its bytes, the face index in a collection, its style name. */
  load?: (family: string, weight: number, italic: boolean) => Promise<{ data: ArrayBuffer; index: number; style: string; family: string } | null>;
  /** A face finished loading: text in that family can be shaped now. */
  ready?: (family: string) => void;
} = {};

// ───── what a text asks for ─────

/** Case as typed, or changed (one letter for one, so character styles stay on their letters). */
export function casedText(t: TextNode, s = t.text): string {
  const c = t.caps;
  if (!c || c === 'small' || c === 'allsmall') return s;
  const one = (ch: string, up: boolean) => { const v = up ? ch.toUpperCase() : ch.toLowerCase(); return v.length === ch.length ? v : ch; };
  if (c === 'upper') return Array.from(s, (ch) => one(ch, true)).join('');
  if (c === 'lower') return Array.from(s, (ch) => one(ch, false)).join('');
  // Title Case: the first letter of each word up.
  let out = '', start = true;
  for (const ch of s) { out += start ? one(ch, true) : ch; start = /\s|-|\//.test(ch); }
  return out;
}

/** The OpenType features to shape with (tag → value), the text's own and those its settings imply. */
export function featuresOf(t: TextNode): Record<string, number> {
  const f: Record<string, number> = { ...(t.ot ?? {}) };
  if (t.kerning === false) f.kern = 0;
  if (t.caps === 'small') f.smcp = 1;
  if (t.caps === 'allsmall') { f.smcp = 1; f.c2sc = 1; }
  return f;
}
/** True when the text needs HarfBuzz (an OpenType feature or a variable axis of its own). */
export const wantsShaping = (t: TextNode) => !!(t.ot && Object.keys(t.ot).length) || !!(t.axes && Object.keys(t.axes).length);

/** The canvas's own settings for a text (applied wherever it is measured or drawn by the canvas). */
export function canvasTextSettings(ctx: { fontKerning?: string; fontVariantCaps?: string; wordSpacing?: string }, t: TextNode | null) {
  const c = ctx as Record<string, unknown>;
  if ('fontKerning' in c) c.fontKerning = t?.kerning === false ? 'none' : 'normal';
  if ('fontVariantCaps' in c) c.fontVariantCaps = t?.caps === 'small' ? 'small-caps' : t?.caps === 'allsmall' ? 'all-small-caps' : 'normal';
  if ('wordSpacing' in c) c.wordSpacing = `${t?.wordSpacing ?? 0}px`;
}

// ───── HarfBuzz, faces ─────

let hb: HBModule | null = null;
let hbLoading: Promise<HBModule | null> | null = null;
function harfbuzz(): HBModule | null {
  if (hb || hbLoading) return hb;
  hbLoading = import('harfbuzzjs').then((m) => (hb = m)).catch((e) => { console.warn('HarfBuzz did not load', e); return null; });
  return null;
}
/** Wait for HarfBuzz (tests, the glyph panel). */
export const harfbuzzReady = async () => { harfbuzz(); await hbLoading; return !!hb; };

const GENERIC: Record<string, string> = {
  'system-ui': 'Segoe UI', '-apple-system': 'Segoe UI', 'ui-sans-serif': 'Segoe UI', 'sans-serif': 'Arial', serif: 'Times New Roman',
  'ui-serif': 'Times New Roman', monospace: 'Consolas', 'ui-monospace': 'Consolas', cursive: 'Comic Sans MS', fantasy: 'Impact',
};
/** The families a CSS font-family list names, in order (generic names as the Windows font they mean). */
export const familyList = (css: string) => css.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean).map((f) => GENERIC[f] ?? f);

const faces = new Map<string, Face | null>();
/** Bumped whenever a face finishes loading (layout caches include it, so shaped widths replace measured ones). */
export let typeEpoch = 0;
const loading = new Set<string>();
const faceKey = (family: string, weight: number, italic: boolean) => `${family}|${Math.round(weight / 100) * 100}|${italic ? 'i' : 'n'}`;

const AXIS_NAMES: Record<string, string> = { wght: 'Weight', wdth: 'Width', slnt: 'Slant', ital: 'Italic', opsz: 'Optical size', GRAD: 'Grade', XTRA: 'X transparent', YOPQ: 'Y opaque', CASL: 'Casual', MONO: 'Monospace', CRSV: 'Cursive', SOFT: 'Softness', WONK: 'Wonky' };

/** A face for a CSS family list at a weight / slant, if loaded (starts loading it otherwise and returns null). */
export function faceFor(css: string, weight: number, italic: boolean): Face | null {
  for (const family of familyList(css)) {
    const k = faceKey(family, weight, italic);
    if (faces.has(k)) { const f = faces.get(k)!; if (f) return f; continue; }
    if (!loading.has(k) && typeHooks.load) void loadFace(family, weight, italic, k);
    return null;
  }
  return null;
}
async function loadFace(family: string, weight: number, italic: boolean, k: string) {
  loading.add(k);
  try {
    harfbuzz();
    const [m, file] = await Promise.all([hbLoading, typeHooks.load!(family, weight, italic)]);
    if (!m || !file) { faces.set(k, null); typeHooks.ready?.(family); return; }
    const blob = new m.Blob(file.data);
    const face = new m.Face(blob, file.index);
    const ax = face.getAxisInfos();
    const axes: AxisInfo[] = Object.values(ax).map((a) => ({ tag: a.tag, name: AXIS_NAMES[a.tag] ?? (safeName(face, a.nameId) || a.tag), min: a.min, max: a.max, def: a.default }));
    const tags = [...new Set([...face.getTableFeatureTags('GSUB'), ...face.getTableFeatureTags('GPOS')])];
    const features = tags.map((tag, i) => ({ tag, name: featureName(face, tag, i) }));
    let uni: number[] | null = null;
    const info: FaceInfo = { family: file.family, style: file.style, upem: face.upem, axes, features, unicodes: () => (uni ??= Array.from(face.collectUnicodes())) };
    faces.set(k, { info, face, fonts: new Map(), glyphs: new Map() });
    typeEpoch++;
    typeHooks.ready?.(family);
  } catch (e) { console.warn('Font did not load for shaping', family, e); faces.set(k, null); typeHooks.ready?.(family); }
  finally { loading.delete(k); }
}
function safeName(face: HBFace, id: number) { try { return face.getName(id, 'en') || ''; } catch { return ''; } }
/** A stylistic set's own name from the font (ss01 "Single-story a"), else none. */
function featureName(face: HBFace, tag: string, _i: number): string {
  if (!/^ss\d\d$/.test(tag)) return '';
  try {
    const list = face.getTableFeatureTags('GSUB');
    const idx = list.indexOf(tag);
    const ids = idx >= 0 ? face.getFeatureNameIds('GSUB', idx) : undefined;
    const nid = (ids as { uiLabelNameId?: number } | undefined)?.uiLabelNameId;
    return nid ? safeName(face, nid) : '';
  } catch { return ''; }
}

/** What the font in front of a text offers (axes, features, glyphs), or null until it is loaded / when not found. */
export function faceInfo(t: TextNode): FaceInfo | null { return faceFor(t.fontFamily, t.fontWeight, t.fontStyle === 'italic')?.info ?? null; }
/** Whether a family list resolves to a font file (false: none found, null: still looking). */
export function faceState(t: TextNode): 'ready' | 'loading' | 'missing' {
  if (faceFor(t.fontFamily, t.fontWeight, t.fontStyle === 'italic')) return 'ready';
  return familyList(t.fontFamily).some((f) => loading.has(faceKey(f, t.fontWeight, t.fontStyle === 'italic'))) ? 'loading' : 'missing';
}

/** The variation settings a text draws with: its own axes, its weight on a wght axis, its slant on ital / slnt. */
function variationsOf(f: Face, t: TextNode, weight: number, italic: boolean): Record<string, number> {
  const v: Record<string, number> = {};
  const has = (tag: string) => f.info.axes.find((a) => a.tag === tag);
  const w = has('wght'); if (w) v.wght = Math.max(w.min, Math.min(w.max, weight));
  if (italic && !/italic|oblique/i.test(f.info.style)) { const it = has('ital'); if (it) v.ital = it.max; else { const sl = has('slnt'); if (sl) v.slnt = Math.max(sl.min, Math.min(sl.max, -10)); } }
  for (const [k, val] of Object.entries(t.axes ?? {})) { const a = has(k); if (a) v[k] = Math.max(a.min, Math.min(a.max, val)); }
  return v;
}
function fontFor(f: Face, vars: Record<string, number>): { font: HBFont; key: string } {
  const key = Object.entries(vars).sort().map(([k, v]) => `${k}=${v}`).join(',');
  let font = f.fonts.get(key);
  if (!font && hb) {
    font = new hb.Font(f.face);
    if (key) font.setVariations(Object.entries(vars).map(([k, v]) => new hb!.Variation(k, v)));
    f.fonts.set(key, font);
  }
  return { font: font!, key };
}

/** A glyph's outline in font units (y up) as a flat list: op, then its points (0 move, 1 line, 2 quad, 3 cubic, 4 close). */
function glyphCmds(f: Face, font: HBFont, vkey: string, gid: number): Float64Array {
  const k = `${vkey}#${gid}`;
  let c = f.glyphs.get(k);
  if (c) return c;
  const out: number[] = [];
  const d = font.glyphToPath(gid);
  const re = /([MLQCZ])([^MLQCZ]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) {
    const n = m[2].trim() ? m[2].trim().split(/[\s,]+/).map(Number) : [];
    if (m[1] === 'M') out.push(0, n[0], n[1]);
    else if (m[1] === 'L') out.push(1, n[0], n[1]);
    else if (m[1] === 'Q') out.push(2, n[0], n[1], n[2], n[3]);
    else if (m[1] === 'C') out.push(3, n[0], n[1], n[2], n[3], n[4], n[5]);
    else out.push(4);
  }
  c = new Float64Array(out);
  if (f.glyphs.size > 6000) f.glyphs.clear();
  f.glyphs.set(k, c);
  return c;
}

// ───── shaping ─────

export interface Shaped {
  /** Advance of the whole run, without letter spacing (the canvas's measureText). */
  width: number;
  /** Glyphs: id, pen x (letter and word spacing included), offset, for drawing. */
  glyphs: { gid: number; x: number; dx: number; dy: number }[];
  scale: number;
  face: Face; font: HBFont; vkey: string;
}
const shapedCache = new Map<string, Shaped | null>();
const FONT_RE = /^(normal|italic) (\d+) ([\d.e+-]+)px (.*)$/;

/**
 * Shape a run of a text in a CSS font (as `fontString` / `pieceFont` write it), with the text's features, axes,
 * letter and word spacing. Null when the text doesn't ask for HarfBuzz, or its face isn't loaded yet.
 */
export function shapeRun(t: TextNode, text: string, css: string): Shaped | null {
  if (!wantsShaping(t)) return null;
  const m = FONT_RE.exec(css);
  if (!m) return null;
  const italic = m[1] === 'italic', weight = +m[2], size = +m[3];
  const f = faceFor(m[4], weight, italic);
  if (!f || !hb) return null;
  const vars = variationsOf(f, t, weight, italic), feats = featuresOf(t);
  const key = `${f.info.family}|${f.info.style}|${size}|${JSON.stringify(vars)}|${JSON.stringify(feats)}|${t.letterSpacing}|${t.wordSpacing ?? 0}|${text}`;
  if (shapedCache.has(key)) return shapedCache.get(key)!;
  const { font, key: vkey } = fontFor(f, vars);
  const buf = new hb.Buffer();
  buf.addText(text);
  buf.guessSegmentProperties();
  hb.shape(font, buf, Object.entries(feats).map(([tag, v]) => new hb!.Feature(tag, v)));
  const infos = buf.getGlyphInfos(), pos = buf.getGlyphPositions();
  const s = size / f.info.upem, ls = t.letterSpacing, ws = t.wordSpacing ?? 0;
  const glyphs: Shaped['glyphs'] = [];
  let x = 0, adv = 0;
  infos.forEach((g, i) => {
    glyphs.push({ gid: g.codepoint, x, dx: pos[i].xOffset * s, dy: pos[i].yOffset * s });
    const a = pos[i].xAdvance * s;
    x += a; adv += a;
    // Letter spacing after each character (a ligature counts its letters), word spacing after each space.
    const next = infos[i + 1]?.cluster ?? text.length;
    if (next !== g.cluster) {
      const chars = Math.max(1, next - g.cluster);
      x += ls * chars;
      for (let c = g.cluster; c < next; c++) if (text[c] === ' ') { x += ws; adv += ws; }
    }
  });
  const out: Shaped = { width: adv, glyphs, scale: s, face: f, font, vkey };
  if (shapedCache.size > 2000) shapedCache.clear();
  shapedCache.set(key, out);
  return out;
}

/** Width of a run as the canvas would measure it (shaped when the text asks for it). */
export function runWidth(t: TextNode, text: string, css: string, measure: () => number): number {
  const sh = shapeRun(t, text, css);
  return sh ? sh.width : measure();
}

/** The shaped run's outline at a pen start (x, baseline y), as Path2D (drawing) or PathData (outlines). */
export function runPath2D(sh: Shaped, x0: number, y0: number): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  const p = new Path2D();
  eachPoint(sh, x0, y0, (op, a) => {
    if (op === 0) p.moveTo(a[0], a[1]); else if (op === 1) p.lineTo(a[0], a[1]);
    else if (op === 2) p.quadraticCurveTo(a[0], a[1], a[2], a[3]); else if (op === 3) p.bezierCurveTo(a[0], a[1], a[2], a[3], a[4], a[5]); else p.closePath();
  });
  return p;
}
export function runOutline(sh: Shaped, x0: number, y0: number): PathData {
  const out: PathData = [];
  let cur: SubPath | null = null;
  let px = 0, py = 0;
  const node = (x: number, y: number) => ({ x, y, ix: x, iy: y, ox: x, oy: y });
  eachPoint(sh, x0, y0, (op, a) => {
    if (op === 0) { cur = { closed: false, nodes: [node(a[0], a[1])] }; out.push(cur); px = a[0]; py = a[1]; return; }
    if (!cur) return;
    const last = cur.nodes[cur.nodes.length - 1];
    if (op === 1) { cur.nodes.push(node(a[0], a[1])); px = a[0]; py = a[1]; }
    else if (op === 2) {
      // Quadratic → cubic: the handles two thirds of the way to the control point.
      last.ox = px + (2 / 3) * (a[0] - px); last.oy = py + (2 / 3) * (a[1] - py);
      const n = node(a[2], a[3]); n.ix = a[2] + (2 / 3) * (a[0] - a[2]); n.iy = a[3] + (2 / 3) * (a[1] - a[3]);
      cur.nodes.push(n); px = a[2]; py = a[3];
    } else if (op === 3) {
      last.ox = a[0]; last.oy = a[1];
      const n = node(a[4], a[5]); n.ix = a[2]; n.iy = a[3];
      cur.nodes.push(n); px = a[4]; py = a[5];
    } else {
      cur.closed = true;
      // The closing point usually repeats the start: merged, keeping its incoming handle.
      const first = cur.nodes[0], end = cur.nodes[cur.nodes.length - 1];
      if (cur.nodes.length > 1 && Math.abs(first.x - end.x) < 1e-9 && Math.abs(first.y - end.y) < 1e-9) { first.ix = end.ix; first.iy = end.iy; cur.nodes.pop(); }
      cur = null;
    }
  });
  return out.filter((sp) => sp.nodes.length > 1);
}
function eachPoint(sh: Shaped, x0: number, y0: number, put: (op: number, a: number[]) => void) {
  const s = sh.scale;
  for (const g of sh.glyphs) {
    const c = glyphCmds(sh.face, sh.font, sh.vkey, g.gid), ox = x0 + g.x + g.dx, oy = y0 - g.dy;
    const X = (v: number) => ox + v * s, Y = (v: number) => oy - v * s;
    for (let i = 0; i < c.length;) {
      const op = c[i++];
      if (op === 0 || op === 1) { put(op, [X(c[i]), Y(c[i + 1])]); i += 2; }
      else if (op === 2) { put(op, [X(c[i]), Y(c[i + 1]), X(c[i + 2]), Y(c[i + 3])]); i += 4; }
      else if (op === 3) { put(op, [X(c[i]), Y(c[i + 1]), X(c[i + 2]), Y(c[i + 3]), X(c[i + 4]), Y(c[i + 5])]); i += 6; }
      else put(4, []);
    }
  }
}

/** One character's outline in a face (the Glyphs panel), fitted in a box of `size` units, y down. */
export function glyphPreview(info: FaceInfo, cp: number): string {
  for (const f of faces.values()) {
    if (!f || f.info !== info || !hb) continue;
    const { font, key } = fontFor(f, {});
    const gid = font.nominalGlyph(cp);
    if (gid === undefined) return '';
    const c = glyphCmds(f, font, key, gid), u = f.info.upem;
    let d = '';
    const X = (v: number) => (v / u * 100).toFixed(1), Y = (v: number) => ((u * 0.8 - v) / u * 100).toFixed(1);
    for (let i = 0; i < c.length;) {
      const op = c[i++];
      if (op === 0) { d += `M${X(c[i])} ${Y(c[i + 1])}`; i += 2; }
      else if (op === 1) { d += `L${X(c[i])} ${Y(c[i + 1])}`; i += 2; }
      else if (op === 2) { d += `Q${X(c[i])} ${Y(c[i + 1])} ${X(c[i + 2])} ${Y(c[i + 3])}`; i += 4; }
      else if (op === 3) { d += `C${X(c[i])} ${Y(c[i + 1])} ${X(c[i + 2])} ${Y(c[i + 3])} ${X(c[i + 4])} ${Y(c[i + 5])}`; i += 6; }
      else d += 'Z';
    }
    return d;
  }
  return '';
}

/** CSS for SVG export: the features and axes as font-feature-settings / font-variation-settings, and the rest. */
export function typeCss(t: TextNode): string {
  const parts: string[] = [];
  const ot = t.ot ?? {};
  if (Object.keys(ot).length) parts.push(`font-feature-settings:${Object.entries(ot).map(([k, v]) => `'${k}' ${v}`).join(',')}`);
  if (t.axes && Object.keys(t.axes).length) parts.push(`font-variation-settings:${Object.entries(t.axes).map(([k, v]) => `'${k}' ${v}`).join(',')}`);
  if (t.kerning === false) parts.push('font-kerning:none');
  if (t.caps === 'small') parts.push('font-variant-caps:small-caps');
  if (t.caps === 'allsmall') parts.push('font-variant-caps:all-small-caps');
  if (t.wordSpacing) parts.push(`word-spacing:${t.wordSpacing}px`);
  return parts.join(';');
}
/** The same back from an SVG style (import). */
export function typeFromCss(st: Record<string, string | undefined>): Partial<TextNode> {
  const out: Partial<TextNode> = {};
  const pairs = (s: string | undefined) => Object.fromEntries([...(s ?? '').matchAll(/['"]([\w]{4})['"]\s*(-?[\d.]+)?/g)].map((m) => [m[1], m[2] === undefined ? 1 : +m[2]]));
  const ot = pairs(st['font-feature-settings']); if (Object.keys(ot).length) out.ot = ot;
  const ax = pairs(st['font-variation-settings']); if (Object.keys(ax).length) out.axes = ax;
  if (st['font-kerning'] === 'none') out.kerning = false;
  if (st['font-variant-caps'] === 'small-caps') out.caps = 'small';
  if (st['font-variant-caps'] === 'all-small-caps') out.caps = 'allsmall';
  if (st['text-transform'] === 'uppercase') out.caps = 'upper';
  if (st['text-transform'] === 'lowercase') out.caps = 'lower';
  if (st['text-transform'] === 'capitalize') out.caps = 'title';
  const ws = parseFloat(st['word-spacing'] ?? ''); if (ws) out.wordSpacing = ws;
  return out;
}
