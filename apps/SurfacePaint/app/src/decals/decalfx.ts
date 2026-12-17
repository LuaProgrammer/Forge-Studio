// What a decal is made of: a sticker that can peel, tear, crease and fade, or embroidery sewn from threads. Both work on
// the decal's picture (an image or text) before it is projected, and give two pictures back: its colors with their
// shape, and its relief, roughness and metal (decals.ts lays those onto the layer's channels).
//
// The picture is read once on the CPU (`prepare`): how far every point is from the shape's edge, and for embroidery the
// few thread colors the picture comes down to. Everything the sliders change is one quick pass on the graphics card.
// Lengths are shares of the picture's shorter side, and randomness comes from the seed, so a decal looks the same at
// every texture size.
import * as THREE from 'three';
import { makeRT, pass, readRT, HF, RT } from '../gl/gpu';
import { passMat } from '../gl/shaders';

export interface StickerFx {
  border: number; borderColor: string; backColor: string;
  foldIntensity: number; foldAngle: number; foldSpread: number;
  damage: number; damageIntensity: number; damageScale: number; damageEdges: number; scratches: number; tears: number;
  wrinkles: number; wrinkleScale: number; creases: number; creaseAngle: number; bubbles: number; bubbleSize: number;
  fade: number; yellow: number; dirt: number; thickness: number; rough: number; seed: number;
}
export interface EmbroiderFx {
  thickness: number; length: number; angle: number; variety: number; satin: number; smooth: number; imperfections: number;
  relief: number; puff: number; twist: number; sheen: number; shade: number; fuzz: number;
  colors: number; cols: (string | null)[];
  backing: boolean; backColor: string; rim: number; rimColor: string; seed: number;
}
export interface DecalFx { kind: 'sticker' | 'embroider'; sticker?: StickerFx; embroider?: EmbroiderFx }

export const STICKER0: StickerFx = {
  border: 0.03, borderColor: '#f4f2ec', backColor: '#e9e6dd', foldIntensity: 0, foldAngle: 45, foldSpread: 0.5,
  damage: 0, damageIntensity: 0.5, damageScale: 0.5, damageEdges: 0.5, scratches: 0, tears: 0,
  wrinkles: 0, wrinkleScale: 0.5, creases: 0, creaseAngle: 20, bubbles: 0, bubbleSize: 0.5,
  fade: 0, yellow: 0, dirt: 0, thickness: 0.2, rough: 0.35, seed: 1,
};
export const EMBROIDER0: EmbroiderFx = {
  thickness: 0.3, length: 0.5, angle: 20, variety: 0.5, satin: 0.5, smooth: 0, imperfections: 0.25, relief: 0.5, puff: 0.35, twist: 0.4, sheen: 0.45, shade: 0.6, fuzz: 0.15,
  colors: 6, cols: [], backing: false, backColor: '#2b2b33', rim: 0.04, rimColor: '#1c1c22', seed: 1,
};
/** One-click starting points. */
export const STICKER_PRESETS: { id: string; label: string; title: string; v: Partial<StickerFx> }[] = [
  { id: 'new', label: 'New', title: 'Freshly stuck on: flat and clean', v: {} },
  { id: 'used', label: 'Used', title: 'Some scratches, a few bubbles and worn edges', v: { damage: 0.25, damageIntensity: 0.35, damageEdges: 0.8, scratches: 0.35, wrinkles: 0.2, bubbles: 0.2, fade: 0.15, dirt: 0.15, rough: 0.45 } },
  { id: 'peel', label: 'Peeling', title: 'A corner coming off', v: { foldIntensity: 0.6, foldAngle: 45, foldSpread: 0.45, wrinkles: 0.25, creases: 0.3, damage: 0.15, damageEdges: 0.9 } },
  { id: 'torn', label: 'Torn', title: 'Half scraped off, down to the paper and the surface under it', v: { damage: 0.6, damageIntensity: 0.6, damageScale: 0.55, damageEdges: 0.4, scratches: 0.6, tears: 0.5, foldIntensity: 0.35, foldAngle: 212, wrinkles: 0.4, dirt: 0.4, fade: 0.25, yellow: 0.3, rough: 0.6 } },
  { id: 'old', label: 'Sun-bleached', title: 'Years outside: faded, yellow and cracked', v: { fade: 0.65, yellow: 0.45, creases: 0.5, wrinkles: 0.3, damage: 0.3, damageIntensity: 0.4, damageScale: 0.25, dirt: 0.3, rough: 0.7 } },
];
export const EMBROIDER_PRESETS: { id: string; label: string; title: string; v: Partial<EmbroiderFx> }[] = [
  { id: 'fill', label: 'Stitched', title: 'Sewn straight onto the cloth', v: {} },
  { id: 'patch', label: 'Patch', title: 'On a cloth patch of its own with a sewn rim', v: { backing: true, rim: 0.06, thickness: 0.28, puff: 0.5 } },
  { id: 'satin', label: 'Satin', title: 'Long shiny threads: letters and badges', v: { length: 1, satin: 1, variety: 0, imperfections: 0.1, sheen: 0.75, puff: 0.6, thickness: 0.2 } },
  { id: 'chunky', label: 'Chunky wool', title: 'Thick soft yarn', v: { thickness: 0.65, length: 0.3, twist: 0.9, sheen: 0.05, fuzz: 0.6, imperfections: 0.3, relief: 0.8 } },
  { id: 'worn', label: 'Worn', title: 'Old, with loose and missing threads', v: { imperfections: 0.9, fuzz: 0.5, sheen: 0.15, relief: 0.4 } },
];

// ---------------------------------------------------------------- the picture, read once
/** Room around the picture (share of its shorter side) for a border or a rim to grow into. */
const PAD = 0.2;
const SIZE = 1024;
interface Prep { pic: THREE.CanvasTexture; field: THREE.DataTexture; W: number; H: number; pw: number; ph: number; palette: [number, number, number][] }
const preps = new Map<string, Prep>();
const ids = new WeakMap<object, number>(); let nextId = 1;
const idOf = (o: object) => { let i = ids.get(o); if (!i) ids.set(o, (i = nextId++)); return i; };

/** Distance to the nearest set cell for each cell (Felzenszwalb's exact transform), in cells. */
function distance(on: Uint8Array, W: number, H: number): Float32Array {
  const INF = 1e12, d = new Float32Array(W * H), n = Math.max(W, H), f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let i = 0; i < d.length; i++) d[i] = on[i] ? 0 : INF;
  const line = (at: number, step: number, len: number) => {
    let k = 0, any = false; for (let q = 0; q < len; q++) { f[q] = d[at + q * step]; if (f[q] < INF) any = true; }
    if (!any) return;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0; for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const g = q - v[k]; d[at + q * step] = Math.min(INF, g * g + f[v[k]]); }
  };
  for (let x = 0; x < W; x++) line(x, W, H);
  for (let y = 0; y < H; y++) line(y * W, 1, W);
  for (let i = 0; i < d.length; i++) d[i] = Math.sqrt(d[i]);
  return d;
}

/** The few colors a picture comes down to (k-means from its most different ones, commonest first). */
function paletteOf(px: Uint8ClampedArray, alpha: Uint8Array, n: number): [number, number, number][] {
  // counted in 5-bit steps per channel, so it costs the same for any picture
  const count = new Map<number, [number, number, number, number]>();
  const step = Math.max(1, Math.floor(alpha.length / 60000));
  for (let i = 0; i < alpha.length; i += step) {
    if (alpha[i] < 200) continue; const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const c = count.get(k); if (c) { c[0] += r; c[1] += g; c[2] += b; c[3]++; } else count.set(k, [r, g, b, 1]);
  }
  const cells = [...count.values()].map(([r, g, b, w]) => ({ c: [r / w, g / w, b / w] as [number, number, number], w })).sort((a, b) => b.w - a.w).slice(0, 600);
  if (!cells.length) return [[255, 255, 255]];
  const d2 = (a: number[], b: number[]) => { const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2]; return 2 * dr * dr + 4 * dg * dg + 3 * db * db; };
  const total = cells.reduce((s, c) => s + c.w, 0);
  const out: [number, number, number][] = [cells[0].c];
  while (out.length < n) {
    // the next one: far from those there are, and common enough to matter (the soft edge between two colors isn't)
    let best = -1, bs = 0; cells.forEach((c, i) => { const s = Math.min(...out.map((o) => d2(o, c.c))) * Math.sqrt(c.w / total); if (s > bs) { bs = s; best = i; } });
    if (best < 0 || bs < 25) break; out.push(cells[best].c);
  }
  const weight = new Array(out.length).fill(0);
  for (let it = 0; it < 8; it++) {
    const sum = out.map(() => [0, 0, 0, 0]);
    for (const c of cells) { let b = 0, bd = Infinity; out.forEach((o, i) => { const q = d2(o, c.c); if (q < bd) { bd = q; b = i; } }); const s = sum[b]; s[0] += c.c[0] * c.w; s[1] += c.c[1] * c.w; s[2] += c.c[2] * c.w; s[3] += c.w; }
    sum.forEach((s, i) => { weight[i] = s[3]; if (s[3]) out[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  return out.map((c, i) => ({ c, w: weight[i] })).filter((x) => x.w > 0).sort((a, b) => b.w - a.w).map((x) => x.c);
}

/** Read a picture: its colors, shape and distances. `alpha`: its transparency is the shape (else its brightness, or all of it). */
function prepare(tex: THREE.Texture, shape: 'alpha' | 'bright' | 'all', colors: number): Prep | null {
  const im = tex.image as CanvasImageSource & { width: number; height: number };
  if (!im?.width || !im?.height) return null;
  const key = `${idOf(tex)}:${(tex as any).version}:${shape}:${colors}`;
  const was = preps.get(key); if (was) { preps.delete(key); preps.set(key, was); return was; }
  const a = im.width / im.height, short = Math.min(1, 1 / a), pw = 1 + (2 * PAD * Math.min(1, a)) / a, ph = 1 + 2 * PAD * Math.min(1, a); void short;
  // the padded picture: pw × ph of the picture's own width and height
  const full = a * pw / ph, W = full >= 1 ? SIZE : Math.max(8, Math.round(SIZE * full)), H = full >= 1 ? Math.max(8, Math.round(SIZE / full)) : SIZE;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high'; // a picture loaded ready for the graphics card is kept bottom row first
  if (!tex.flipY) { g.translate(0, H); g.scale(1, -1); }
  g.drawImage(im, (W - W / pw) / 2, (H - H / ph) / 2, W / pw, H / ph); g.setTransform(1, 0, 0, 1, 0, 0);
  const img = g.getImageData(0, 0, W, H), px = img.data, N = W * H, alpha = new Uint8Array(N);
  const x0 = (W - W / pw) / 2, x1 = W - x0, y0 = (H - H / ph) / 2, y1 = H - y0;
  for (let i = 0; i < N; i++) {
    const x = i % W, y = (i / W) | 0, inside = x >= x0 - 0.5 && x < x1 - 0.5 && y >= y0 - 0.5 && y < y1 - 0.5;
    alpha[i] = shape === 'alpha' ? px[i * 4 + 3] : !inside ? 0 : shape === 'all' ? 255 : Math.round((px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3);
  }
  const unit = Math.min(W / pw, H / ph);   // pixels in the picture's shorter side
  const solid = new Uint8Array(N), open = new Uint8Array(N); for (let i = 0; i < N; i++) { solid[i] = alpha[i] > 127 ? 1 : 0; open[i] = 1 - solid[i]; }
  const toSolid = distance(solid, W, H), toOpen = distance(open, W, H);
  const palette: [number, number, number][] = colors > 0 ? paletteOf(px, alpha, colors) : [];
  let label = new Uint8Array(N); let region: Float32Array | null = null;
  if (colors > 0) {
    const near = new Map<number, number>();
    for (let i = 0; i < N; i++) {
      if (!solid[i]) { label[i] = 255; continue; }
      const r = px[i * 4], gg = px[i * 4 + 1], b = px[i * 4 + 2], k = ((r >> 2) << 12) | ((gg >> 2) << 6) | (b >> 2);
      let l = near.get(k);
      if (l === undefined) { let bd = Infinity; l = 0; for (let j = 0; j < palette.length; j++) { const p = palette[j], q = 2 * (r - p[0]) ** 2 + 4 * (gg - p[1]) ** 2 + 3 * (b - p[2]) ** 2; if (q < bd) { bd = q; l = j; } } near.set(k, l); }
      label[i] = l;
    }
    // the commonest color around each point: clears the thin wrong-colored lines that soft edges leave
    if (palette.length > 2) {
      const out = label.slice(), tally = new Uint8Array(256);
      for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
        const i = y * W + x; if (label[i] === 255 || (label[i] === label[i - 1] && label[i] === label[i + 1] && label[i] === label[i - W] && label[i] === label[i + W])) continue;
        let best = label[i], bn = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const l = label[i + dy * W + dx]; if (l === 255) continue; if (++tally[l] > bn) { bn = tally[l]; best = l; } }
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) tally[label[i + dy * W + dx]] = 0;
        out[i] = best;
      }
      label = out;
    }
    const edge = new Uint8Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if ((x + 1 < W && label[i] !== label[i + 1]) || (y + 1 < H && label[i] !== label[i + W])) edge[i] = 1; }
    region = distance(edge, W, H);
  }
  const half = new Uint16Array(N * 4), F = THREE.DataUtils.toHalfFloat;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, o = ((H - 1 - y) * W + x) * 4, soft = (alpha[i] - 127.5) / 255;
    // at the edge itself the picture's own softness places it between two pixels
    const sd = solid[i] ? Math.max(0, toOpen[i] - 1) + Math.max(0, soft) : -(Math.max(0, toSolid[i] - 1) + Math.max(0, -soft));
    half[o] = F(sd / unit); half[o + 1] = F(region ? region[i] / unit : 0); half[o + 2] = F(label[i]); half[o + 3] = F(1);
  }
  const field = new THREE.DataTexture(half, W, H, THREE.RGBAFormat, THREE.HalfFloatType); field.minFilter = field.magFilter = THREE.LinearFilter; field.needsUpdate = true;
  // color without its transparency, so nothing dark creeps in at the edges: painted outward from the shape
  const flat = document.createElement('canvas'); flat.width = W; flat.height = H; const fg = flat.getContext('2d')!;
  for (const r of [12, 6, 3, 1.5]) { fg.filter = `blur(${r}px)`; fg.drawImage(c, 0, 0); }
  fg.filter = 'none'; fg.drawImage(c, 0, 0);
  const fi = fg.getImageData(0, 0, W, H); for (let i = 3; i < fi.data.length; i += 4) fi.data[i] = 255; fg.putImageData(fi, 0, 0);
  const pic = new THREE.CanvasTexture(flat); pic.colorSpace = THREE.NoColorSpace; pic.generateMipmaps = true; pic.minFilter = THREE.LinearMipmapLinearFilter;
  const p = { pic, field, W, H, pw, ph, palette }; preps.set(key, p);
  if (preps.size > 8) { const [k, v] = preps.entries().next().value!; v.pic.dispose(); v.field.dispose(); preps.delete(k); }
  return p;
}

// ---------------------------------------------------------------- the pass
const HEAD = `uniform sampler2D uPic, uField; uniform vec4 uWin; uniform vec2 uSz, uCells; uniform int uOut; uniform float uSeed; varying vec2 vUv;
// p: the point in shares of the picture's shorter side, from the middle; F(p): x inside distance (minus: outside), y distance to the next color, z which color
float h1(vec2 p){ p = fract(p*vec2(0.1031, 0.1030) + uSeed*0.0713); p += dot(p, p.yx + 33.33); return fract((p.x + p.y)*p.y*17.0); }
vec2 h2(vec2 p){ return vec2(h1(p), h1(p + 57.31)); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f); return mix(mix(h1(i), h1(i + vec2(1,0)), f.x), mix(h1(i + vec2(0,1)), h1(i + vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for(int i = 0; i < 5; i++){ s += a*vn(p); p = mat2(1.6, 1.2, -1.2, 1.6)*p + 7.7; a *= 0.5; } return s/0.97; }
vec2 toUv(vec2 p){ return (p/uSz + 0.5 - uWin.xy)/uWin.zw; }
vec4 F(vec2 p){ return texture2D(uField, clamp(toUv(p), 0.0, 1.0)); }
float label(vec2 p){ ivec2 q = ivec2(clamp(toUv(p), 0.0, 0.9999)*uCells); return texelFetch(uField, q, 0).z; }
vec3 pic(vec2 p){ return texture2D(uPic, clamp(toUv(p), 0.0, 1.0)).rgb; }
vec2 turn(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c*p.x + s*p.y, -s*p.x + c*p.y); }
`;
const STICKER = `${HEAD}
uniform vec3 uBorderC, uBackC; uniform float uBorder, uFoldI, uFoldA, uFoldS, uDmg, uDmgI, uDmgS, uDmgE, uScr, uTear, uWr, uWrS, uCr, uCrA, uBub, uBubS, uFade, uYel, uDirt, uThick, uRough, uReach, uPx;
/** The whole sticker's inside distance, border and all, with torn bites out of its edge. */
float body(vec2 p){
  float d = F(p).x + uBorder;
  if(uTear > 0.0){
    d -= uTear*0.05*max(0.0, fbm(p*9.0) - 0.42)*2.5;
    for(int i = 0; i < 4; i++){ float fi = float(i); vec2 r = h2(vec2(fi, 3.7)); float a = r.x*6.2832; vec2 n = vec2(cos(a), sin(a));
      // a rip running in from the edge: a thin wedge with a ragged side
      vec2 q = turn(p - n*uReach*(1.02 - 0.5*uTear*(0.4 + 0.6*r.y)), a); if(h1(vec2(fi, 9.1)) > uTear*1.3) continue;
      float w = max(0.0, q.x)*0.16 + (fbm(vec2(q.x*30.0, fi*5.0)) - 0.5)*0.02; if(q.x > 0.0) d = min(d, abs(q.y + (fbm(vec2(q.x*9.0, fi*3.0 + 2.0)) - 0.5)*0.08) - w); }
  }
  return d;
}
/** The face of the sticker: its color, and how high it stands (a); gone: where even the paper is torn off. */
vec4 surface(vec2 p, out float rough, out float gone, float shape){
  float b = F(p).x, aa = uPx; vec3 ink = pic(p); vec3 c = mix(uBorderC, ink, smoothstep(-aa, aa, b));
  rough = uRough; gone = 0.0; float h = 0.0;
  // wrinkles: long soft ridges where the paper didn't lie flat
  if(uWr > 0.0){ float s = mix(14.0, 3.0, uWrS); vec2 q = p*s; q += 1.6*vec2(fbm(q*0.5), fbm(q*0.5 + 9.0)); float r = 1.0 - abs(2.0*vn(q) - 1.0); r = pow(r, 5.0)*smoothstep(0.25, 0.7, fbm(p*s*0.4 + 3.0)); h += uWr*0.55*r; c *= 1.0 + uWr*0.12*(r - 0.4); }
  // creases: straight folds once pressed flat, with the print cracked along them
  float crack = 0.0;
  if(uCr > 0.0) for(int i = 0; i < 5; i++){ float fi = float(i); vec2 r = h2(vec2(fi, 21.3)); if(float(i) > uCr*5.0) break;
    vec2 q = turn(p, uCrA + (r.x - 0.5)*1.1 + (i == 2 ? 1.5708 : 0.0)); float y = q.y - (r.y - 0.5)*uReach*1.3 + (fbm(vec2(q.x*5.0, fi*7.0)) - 0.5)*0.03;
    float k = min(1.0, uCr*5.0 - fi); h += k*0.35*exp(-abs(y)*70.0)*(y > 0.0 ? 1.0 : -0.7); crack = max(crack, k*smoothstep(0.010, 0.0, abs(y))*smoothstep(0.35, 0.65, fbm(q*vec2(26.0, 60.0)))); }
  // air bubbles
  if(uBub > 0.0){ float s = mix(16.0, 4.0, uBubS); vec2 q = p*s, g = floor(q); for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++){ vec2 o = g + vec2(float(x), float(y)), r = h2(o + 4.4); if(h1(o + 8.8) > uBub*0.75) continue;
      float R = 0.18 + 0.28*r.x; vec2 e = q - o - 0.5 - (r - 0.5)*0.5; e.x *= 1.0 + 0.35*(r.y - 0.5); float t = 1.0 - dot(e, e)/(R*R); if(t > 0.0){ h += 0.7*sqrt(t)*smoothstep(0.0, 0.3, t); rough -= 0.06*t; } } }
  // age: the sun takes the color, the paper turns yellow, dirt gathers in the low spots and at the edge
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722)); float un = mix(0.75, 1.15, fbm(p*3.0 + 5.0));
  c = mix(c, mix(vec3(lum), vec3(1.0), 0.35)*0.96, clamp(uFade*un, 0.0, 1.0)*0.8); c *= mix(vec3(1.0), vec3(1.0, 0.93, 0.74), uYel*un);
  // the damage: first the print goes (paper shows), then the paper (nothing is left)
  float s = mix(22.0, 4.0, uDmgS), n = fbm(p*s + 11.0)*0.72 + fbm(p*s*vec2(5.0, 4.4) + 2.0)*0.28; float near = exp(-max(shape, 0.0)/0.06);
  n -= near*uDmgE*0.30; n += (1.0 - near)*uDmgE*0.06;
  float scr = 0.0;
  if(uScr > 0.0) for(int i = 0; i < 3; i++){ float fi = float(i); vec2 q = turn(p, 0.5 + fi*1.35 + h1(vec2(fi, 2.0))); float row = floor(q.y*46.0), j = h1(vec2(row, fi*13.0)), L = 1.2 + 3.0*h1(vec2(row, fi + 5.0));
    float x = q.x*L + j*9.0, on = step(h1(vec2(floor(x), row + fi*31.0)), uScr*0.30), f = fract(x), t = abs(fract(q.y*46.0) - 0.5 + (vn(vec2(q.x*22.0, row)) - 0.5)*0.5); scr = max(scr, on*smoothstep(0.0, 0.35, f)*smoothstep(1.0, 0.6, f)*smoothstep(0.02 + 0.16*h1(vec2(row + floor(x), fi + 8.0)), 0.0, t)*smoothstep(0.18, 0.42, vn(vec2(q.x*70.0, row)))); }
  float deep = n - crack*0.5; float cut = uDmg*0.78 + 0.02, e = 0.018; float bare = uDmg > 0.0 ? 1.0 - smoothstep(cut - e, cut + e, deep) : 0.0; bare = max(bare, max(scr, crack*0.8));
  gone = uDmg > 0.0 ? 1.0 - smoothstep(cut*uDmgI - e*0.7, cut*uDmgI + e*0.7, deep + 0.015 - scr*0.12*uDmgI) : 0.0;
  vec3 paper = uBackC*(0.80 + 0.28*fbm(p*vec2(60.0, 75.0)))*mix(vec3(1.0), vec3(1.0, 0.93, 0.74), uYel); c = mix(c, paper, bare); rough = mix(rough, 0.92, bare); h -= bare*0.5*uThick;
  // a thin lifted lip of print around each bare patch
  if(uDmg > 0.0) h += 0.22*smoothstep(0.05, 0.0, abs(deep - cut - 0.025))*(1.0 - bare);
  float g = uDirt*smoothstep(0.35, 0.85, fbm(p*6.0 + 17.0) + near*0.35 + bare*0.18 - h*0.12); c = mix(c, c*vec3(0.42, 0.36, 0.28), g*0.85); rough = mix(rough, 0.88, g*0.8);
  return vec4(c, h);
}
void main(){
  vec2 p = (vUv - 0.5)*uWin2(); float aa = uPx; float shape = body(p); float rough, gone; vec4 s = surface(p, rough, gone, shape);
  float a = smoothstep(-aa, aa, shape)*(1.0 - gone), h = 1.0 + s.a, lift = 0.0; vec3 c = s.rgb;
  // the corner: everything past the fold line is turned back over the rest, its underside up
  if(uFoldI > 0.0){
    vec2 dir = vec2(cos(uFoldA), sin(uFoldA)); float T = uReach*mix(1.0, -0.15, uFoldI); float bend = mix(0.0, 0.9, uFoldS);
    float side = dot(p, vec2(-dir.y, dir.x)); float L = T + bend*side*side/uReach*0.6 + (fbm(vec2(side*4.0, 1.0)) - 0.5)*0.02; float x = dot(p, dir) - L;
    vec2 m = p - 2.0*x*dir; float flap = x <= 0.0 ? smoothstep(-aa, aa, body(m)) : 0.0;
    if(x > 0.0) a = 0.0;
    else {
      // the shadow the flap throws on the sticker under it
      float sh = smoothstep(-0.05, 0.02, body(p + dir*0.02 - 2.0*(dot(p + dir*0.02, dir) - L)*dir)); c *= 1.0 - 0.45*sh*(1.0 - flap)*step(0.001, sh);
      float curl = exp(x/(0.03 + 0.07*uFoldS)); vec3 under = uBackC*(0.90 + 0.10*fbm(p*40.0))*(0.72 + 0.28*smoothstep(0.0, 0.10, -x) + 0.22*curl*smoothstep(0.0, 0.02, -x));
      c = mix(c, under, flap); rough = mix(rough, 0.75, flap); lift = flap*(1.2 + 2.4*curl*(1.0 - 0.6*curl)); a = max(a, flap); h = mix(h, 1.0, flap);
    }
  }
  if(uOut == 0){ gl_FragColor = vec4(clamp(c, 0.0, 1.0), a); return; }
  gl_FragColor = vec4(clamp(0.5 + (uThick*0.12)*h + 0.06*lift*(0.4 + uThick), 0.0, 1.0), clamp(rough, 0.04, 1.0), 0.0, 1.0);
}`;
const THREADS = `${HEAD}
uniform vec3 uCols[12]; uniform vec3 uClothC, uRimC; uniform float uTh, uLen, uAng, uVar, uSatin, uSmooth, uImp, uRel, uPuff, uTwist, uSheen, uShade, uFuzz, uBack, uRim, uPx;
struct T { float h; float k; float tone; vec2 at; };   // height across the thread, how whole it is, its own shade, and the point of its middle line
/** Threads running along angle a: rows th wide, cut into stitches len long, each row shifted. */
T sew(vec2 p, float a, float th, float len, float id){
  vec2 q = turn(p, a); q.y += (vn(vec2(q.x/(th*9.0), id*3.1 + floor(q.y/th))) - 0.5)*th*uImp*0.7;
  float row = floor(q.y/th), f = fract(q.y/th)*2.0 - 1.0, off = fract(row*0.381966 + h1(vec2(row, id))*(0.12 + uImp*0.5));
  float s = q.x/len + off, k = floor(s), g = abs(fract(s)*2.0 - 1.0); vec2 r = h2(vec2(k + id*17.0, row));
  T t; float round_ = sqrt(max(0.0, 1.0 - f*f)); float ends = sqrt(max(0.0, 1.0 - pow(g, 2.0 + len/th)));
  // plies twisted round each other
  float ply = 0.5 + 0.5*sin((q.x/th*1.5 + f*1.3)*6.2832*0.5);
  t.h = round_*mix(0.55, 1.0, ends)*(1.0 - uTwist*0.28*ply); t.h *= 1.0 - uImp*0.35*r.x;
  t.k = 1.0 - step(1.0 - 0.2*pow(max(0.0, uImp - 0.3), 1.6), r.y); t.tone = 1.0 + (r.x - 0.5)*(0.10 + 0.22*uImp);
  t.at = turn(vec2(q.x + (r.y - 0.5)*th*uImp*1.5, (row + 0.5)*th), -a); return t;
}
void main(){
  vec2 p = (vUv - 0.5)*uWin2(); float aa = uPx;
  // stray fibers: the outline itself wavers a little
  vec2 w = (vec2(vn(p/uTh*1.7), vn(p/uTh*1.7 + 31.0)) - 0.5)*uTh*(uFuzz*0.5);
  vec4 f = F(p); float lab = label(p + w); bool ink = lab < 200.0; float e = uTh*0.8;
  float id = ink ? lab : 0.0; float wide = uSatin*0.11;
  float ang = uAng + (h1(vec2(id, 5.5)) - 0.5)*3.1416*uVar; float len = uTh*mix(2.2, 26.0, uLen*uLen);
  bool edge = ink && f.y < wide;
  if(edge){ // satin: the threads run straight in from the edge of their color, in steps of 15 degrees so they stay parallel
    float q = uPx*3.0 + uTh*0.6; vec2 g = vec2(F(p + vec2(q, 0.0)).y - F(p - vec2(q, 0.0)).y, F(p + vec2(0.0, q)).y - F(p - vec2(0.0, q)).y);
    if(dot(g, g) > 1e-9){ ang = floor(atan(g.y, g.x)/0.2618 + 0.5)*0.2618; len = max(wide*2.2, uTh*4.0); } else edge = false; }
  T t = sew(p, ang, uTh, len, id); vec2 at = t.at + w; float l2 = label(at); bool on = l2 < 200.0;
  // a thread keeps the color it has in its middle line, so colors meet in little steps as sewn ones do
  vec3 c = vec3(0.0); float h = 0.0, a = 0.0, rough = mix(0.92, 0.30, uSheen), flatness = uSmooth*(edge ? 0.5 : 1.0);
  float lift = (1.0 - exp(-max(f.x, 0.0)/0.05))*uPuff + (1.0 - exp(-max(f.y, 0.0)/0.04))*uPuff*0.6;
  if(on){
    float hh = mix(t.h, 0.82, flatness); int i = int(l2 + 0.5); c = uCols[i < 11 ? i : 11];
    // light along the thread: bright on its back, dark between threads
    c *= t.tone*mix(1.0, mix(0.34, 1.12, smoothstep(0.0, 0.95, hh)), uShade); c += uSheen*0.16*pow(hh, 6.0)*(0.6 + 0.4*cos(2.0*(ang - 0.6)))*(0.4 + c);
    h = 0.45 + 0.55*hh*uRel*1.6 + lift*0.9; a = t.k; rough += (1.0 - hh)*0.12;
  }
  if(uBack > 0.5){ // the patch under it: twill cloth, and a rim sewn over its edge
    float out_ = F(p).x + 0.045 + uRim; float ac = smoothstep(-aa, aa, out_); vec2 q = p/(uTh*0.75); float tw = fract((q.x + q.y)*0.5), we = 0.5 + 0.5*sin((q.x - q.y)*3.1416);
    vec3 cl = uClothC*(0.72 + 0.36*smoothstep(0.1, 0.5, tw)*smoothstep(1.0, 0.6, tw))*(0.93 + 0.14*we)*(0.94 + 0.12*vn(p*70.0)); float ch = 0.16 + 0.12*smoothstep(0.0, 0.5, tw)*smoothstep(1.0, 0.5, tw);
    if(out_ < uRim*1.15 && uRim > 0.001){ float qd = uPx*3.0 + uTh*0.6; vec2 g = vec2(F(p + vec2(qd, 0.0)).x - F(p - vec2(qd, 0.0)).x, F(p + vec2(0.0, qd)).x - F(p - vec2(0.0, qd)).x); float ra = floor(atan(g.y, g.x)/0.1745 + 0.5)*0.1745;
      T r = sew(p, ra, uTh*1.15, uRim*4.0 + uTh*4.0, 40.0); float dome = sqrt(max(0.0, 1.0 - pow(abs(out_/(uRim*1.15)*2.0 - 1.0), 2.5))); cl = uRimC*r.tone*mix(1.0, mix(0.36, 1.12, r.h), uShade)*(0.55 + 0.5*dome); ch = 0.35 + (0.5*r.h*uRel*1.4 + 0.8)*dome; ac *= smoothstep(-0.1, 0.12, dome + 0.2*r.h); }
    c = mix(cl, c, a); h = mix(ch, h + 0.22, a); rough = mix(out_ < uRim*1.15 ? rough : 0.95, rough, a); a = max(a, ac);
  } else if(!on && uFuzz > 0.0 && f.x > -uTh*1.4){ // loose fibers just outside the stitching
    vec2 q = turn(p, 0.9 + 2.0*vn(p/uTh*0.35)); float fib = smoothstep(0.80, 0.97, vn(vec2(q.x/uTh*0.9, q.y/uTh*7.0)))*smoothstep(-uTh*1.4, 0.0, f.x)*uFuzz; if(fib > 0.02){ c = uCols[0]; vec2 n = normalize(vec2(F(p + vec2(0.01, 0.0)).x - F(p - vec2(0.01, 0.0)).x, F(p + vec2(0.0, 0.01)).x - F(p - vec2(0.0, 0.01)).x) + 1e-6); float ln = label(p + n*uTh*1.8); if(ln < 200.0) c = uCols[int(ln + 0.5) < 11 ? int(ln + 0.5) : 11]; a = fib*0.8; h = 0.3; rough = 0.95; } }
  if(uOut == 0){ gl_FragColor = vec4(clamp(c, 0.0, 1.0), a); return; }
  gl_FragColor = vec4(clamp(0.5 + 0.17*h, 0.0, 1.0), clamp(rough, 0.04, 1.0), 0.0, 1.0);
}`;
const common = () => ({ uPic: { value: null as any }, uField: { value: null as any }, uWin: { value: new THREE.Vector4() }, uSz: { value: new THREE.Vector2() }, uCells: { value: new THREE.Vector2() }, uView: { value: new THREE.Vector2() }, uOut: { value: 0 }, uSeed: { value: 1 }, uPx: { value: 0.002 } });
const num = (names: string) => Object.fromEntries(names.split(' ').map((n) => [n, { value: 0 }]));
// the size of what is drawn, in shares of the picture's shorter side (the picture and its border or rim)
const size = (fs: string) => fs.replace('varying vec2 vUv;', 'varying vec2 vUv; uniform vec2 uView;').replace(/uWin2\(\)/g, 'uView');
const matSticker = passMat(size(STICKER), { ...common(), uBorderC: { value: new THREE.Color() }, uBackC: { value: new THREE.Color() }, ...num('uBorder uFoldI uFoldA uFoldS uDmg uDmgI uDmgS uDmgE uScr uTear uWr uWrS uCr uCrA uBub uBubS uFade uYel uDirt uThick uRough uReach') });
const matThreads = passMat(size(THREADS), { ...common(), uCols: { value: Array.from({ length: 12 }, () => new THREE.Vector3()) }, uClothC: { value: new THREE.Color() }, uRimC: { value: new THREE.Color() }, ...num('uTh uLen uAng uVar uSatin uSmooth uImp uRel uPuff uTwist uSheen uShade uFuzz uBack uRim') });
const rgb = (c: THREE.Color, hex: string) => { const v = parseInt(hex.slice(1), 16); c.setRGB(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, THREE.LinearSRGBColorSpace); };

const matSee = passMat('uniform sampler2D t; varying vec2 vUv; void main(){ gl_FragColor = texture2D(t, vUv); }', { t: { value: null } });

export interface FxPicture { tex: THREE.Texture; detail: THREE.Texture; aspect: number }
interface Made { color: RT; detail: RT; aspect: number; src: string }
const made = new Map<string, Made>(); const KEEP = 12;
/** What each slot on screen holds while its settings change: the old pictures are drawn over instead of piling up. */
export const stickerOf = (fx?: DecalFx) => ({ ...STICKER0, ...fx?.sticker });
export const embroiderOf = (fx?: DecalFx) => ({ ...EMBROIDER0, ...fx?.embroider });
/** The thread colors the picture comes down to (for the color rows), or none while it loads. */
export function threadColors(tex: THREE.Texture | null, shape: 'alpha' | 'bright' | 'all', colors: number): string[] {
  const p = tex ? prepare(tex, shape, colors) : null;
  return p ? p.palette.map((c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')) : [];
}

/** A decal's picture made into a sticker or embroidery. */
export function fxPicture(fx: DecalFx, tex: THREE.Texture, shape: 'alpha' | 'bright' | 'all'): FxPicture | null {
  const st = fx.kind === 'sticker' ? stickerOf(fx) : null, em = fx.kind === 'embroider' ? embroiderOf(fx) : null;
  const src = `${idOf(tex)}:${(tex as any).version}:${shape}`, key = `${src}:${fx.kind}:${JSON.stringify(st ?? em)}`;
  const was = made.get(key); if (was) { made.delete(key); made.set(key, was); return { tex: was.color.texture, detail: was.detail.texture, aspect: was.aspect }; }
  const p = prepare(tex, shape, em ? Math.max(1, Math.min(12, Math.round(em.colors))) : 0); if (!p) return null;
  // the part of the padded picture that is drawn: the picture and whatever grows out of it
  const im = tex.image as { width: number; height: number }, a = im.width / im.height, sx = Math.max(1, a), sy = Math.max(1, 1 / a);
  const grow = Math.min(PAD - 0.01, st ? Math.max(0, st.border) + 0.005 : em!.backing ? 0.05 + em!.rim : em!.fuzz * 0.02);
  const vx = sx + 2 * grow, vy = sy + 2 * grow, aspect = vx / vy, long = 1536, W = aspect >= 1 ? long : Math.round(long * aspect), H = aspect >= 1 ? Math.round(long / aspect) : long;
  const m = st ? matSticker : matThreads, u = m.uniforms as any;
  u.uPic.value = p.pic; u.uField.value = p.field; u.uSz.value.set(sx, sy); u.uView.value.set(vx, vy); u.uCells.value.set(p.W, p.H); u.uPx.value = vx / W;
  // toUv: from shares of the picture to the padded texture
  u.uWin.value.set((1 - p.pw) / 2, (1 - p.ph) / 2, p.pw, p.ph); u.uSeed.value = (st ?? em)!.seed % 997;
  const set = (o: Record<string, number>) => { for (const [k, v] of Object.entries(o)) u[k].value = v; }, rad = THREE.MathUtils.degToRad;
  if (st) {
    rgb(u.uBorderC.value, st.borderColor); rgb(u.uBackC.value, st.backColor);
    set({ uBorder: st.border, uFoldI: st.foldIntensity, uFoldA: rad(st.foldAngle), uFoldS: st.foldSpread, uDmg: st.damage, uDmgI: st.damageIntensity, uDmgS: st.damageScale, uDmgE: st.damageEdges, uScr: st.scratches, uTear: st.tears, uWr: st.wrinkles, uWrS: st.wrinkleScale, uCr: st.creases, uCrA: rad(st.creaseAngle), uBub: st.bubbles, uBubS: st.bubbleSize, uFade: st.fade, uYel: st.yellow, uDirt: st.dirt, uThick: st.thickness, uRough: st.rough,
      // how far the sticker reaches towards the folded corner
      uReach: Math.abs(Math.cos(rad(st.foldAngle))) * sx / 2 + Math.abs(Math.sin(rad(st.foldAngle))) * sy / 2 + st.border });
  } else {
    const e = em!; p.palette.forEach((c, i) => { const hex = e.cols[i]; if (hex) { const v = parseInt(hex.slice(1), 16); u.uCols.value[i].set(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255); } else u.uCols.value[i].set(c[0] / 255, c[1] / 255, c[2] / 255); });
    rgb(u.uClothC.value, e.backColor); rgb(u.uRimC.value, e.rimColor);
    set({ uTh: 0.004 + 0.026 * e.thickness * e.thickness + 0.006 * e.thickness, uLen: e.length, uAng: rad(e.angle), uVar: e.variety, uSatin: e.satin, uSmooth: e.smooth, uImp: e.imperfections, uRel: e.relief, uPuff: e.puff, uTwist: e.twist, uSheen: e.sheen, uShade: e.shade, uFuzz: e.fuzz, uBack: e.backing ? 1 : 0, uRim: e.rim });
  }
  // reuse the oldest pictures of the same size once there are enough
  let o: Made | null = null;
  if (made.size >= KEEP) { const [k, v] = made.entries().next().value!; made.delete(k); if (v.color.width === W && v.color.height === H) o = v; else { v.color.dispose(); v.detail.dispose(); } }
  o ??= { color: makeRT(W, H, { mip: true }), detail: makeRT(W, H, { mip: true, type: HF }), aspect, src };
  o.aspect = aspect; o.src = src;
  u.uOut.value = 0; pass(m, o.color); u.uOut.value = 1; pass(m, o.detail);
  made.set(key, o);
  return { tex: o.color.texture, detail: o.detail.texture, aspect };
}
/** For the tests: the pixels of the newest picture made (colors, then relief / roughness). */
export function lastFxPixels(detail = false): { w: number; h: number; px: Uint8Array } | null {
  const o = [...made.values()].pop(); if (!o) return null;
  const w = o.color.width, h = o.color.height, px = new Uint8Array(w * h * 4), rt = makeRT(w, h);
  matSee.uniforms.t.value = (detail ? o.detail : o.color).texture; pass(matSee, rt); px.set(readRT(rt)); rt.dispose(); return { w, h, px };
}
