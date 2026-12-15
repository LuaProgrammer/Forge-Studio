// The lighting every 3D view uses (Texture Painting's viewport, Material Lab's and Material Graph's preview): one
// cache of environments (the studio room or a Library sky), what each sky is like (how bright it is, where its sun
// is and what color, the color of the sky above and the ground below), and a light rig that puts it all into a
// scene: the environment, a sun that casts soft shadows, a fill from the sky and the ground, and the tone curve.
// Change the look here and every view follows.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { renderer } from './gpu';
import { api } from '../io/api';

export interface EnvInfo {
  /** Image-based light (prefiltered) and the picture behind (null: the studio room has none). */
  env: THREE.Texture; bg: THREE.Texture | null;
  /** Multiplier that brings the sky to the studio room's brightness (without its sun), so a dim sky does not leave
   *  the model dark. 1 for the studio. */
  gain: number;
  /** The sky's sun: where it is (in the sky's own frame, before any turning), its color (brightest channel 1) and how
   *  strongly it stands out. null when the sky has no clear sun (overcast, indoors, the studio). */
  sun: { dir: THREE.Vector3; color: THREE.Color } | null;
  /** The average color above and below the horizon (brightest channel 1), for the fill light. */
  sky: THREE.Color; ground: THREE.Color;
}
const cache = new Map<string, EnvInfo>();
const pending = new Map<string, Promise<EnvInfo>>();
let pmrem: THREE.PMREMGenerator | null = null;
const pm = () => (pmrem ||= new THREE.PMREMGenerator(renderer));

/** How bright the studio room is on average (luminance over the whole sphere): the level every sky is brought to
 *  when "balance" is on. Measured once by drawing the room into a small cube. */
let studioL = 0;
export function studioLum() {
  if (studioL) return studioL;
  const N = 16; const rt = new THREE.WebGLCubeRenderTarget(N, { type: THREE.FloatType }); const cc = new THREE.CubeCamera(0.05, 100, rt);
  const room = new RoomEnvironment(); const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
  cc.update(renderer, room); renderer.toneMapping = tm;
  const buf = new Float32Array(N * N * 4); let sum = 0, wsum = 0;
  for (let f = 0; f < 6; f++) {
    renderer.readRenderTargetPixels(rt, 0, 0, N, N, buf, f);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = ((x + 0.5) / N) * 2 - 1, v = ((y + 0.5) / N) * 2 - 1; const w = 1 / Math.pow(1 + u * u + v * v, 1.5); const k = (y * N + x) * 4;
      sum += (0.2126 * buf[k] + 0.7152 * buf[k + 1] + 0.0722 * buf[k + 2]) * w; wsum += w;
    }
  }
  rt.dispose(); room.dispose();
  studioL = sum / wsum > 1e-3 && isFinite(sum) ? sum / wsum : 0.6; return studioL;
}

/** The studio room: soft, even, neutral light from all around. */
export function studioEnv(): EnvInfo {
  let e = cache.get('studio');
  if (!e) {
    e = { env: pm().fromScene(new RoomEnvironment(), 0.04).texture, bg: null, gain: 1, sun: null, sky: new THREE.Color(1, 1, 1), ground: new THREE.Color(0.85, 0.85, 0.85) };
    cache.set('studio', e);
  }
  return e;
}
/** A Library sky (an .hdr or .exr), loaded once for every view. */
export function loadEnv(id: string, path: string): Promise<EnvInfo> {
  const hit = cache.get(id); if (hit) return Promise.resolve(hit);
  let p = pending.get(id);
  if (!p) {
    p = (async () => {
      const loader = path.toLowerCase().endsWith('.exr') ? new EXRLoader() : new RGBELoader();
      const tex: THREE.DataTexture = await (loader as any).loadAsync(api.libUrl(path));
      tex.mapping = THREE.EquirectangularReflectionMapping;
      const info = analyzeSky(tex);
      // the sky's sun is the directional sun's job (sharp, with shadows): take it out of the image light, or it
      // would be counted twice and burn the model out. The picture behind keeps it.
      const lightTex = info.sunCut > 0 ? withoutSun(tex, info.sunCut) : tex;
      const e: EnvInfo = { env: pm().fromEquirectangular(lightTex).texture, bg: tex, gain: info.gain, sun: info.sun, sky: info.sky, ground: info.ground };
      if (lightTex !== tex) lightTex.dispose();
      cache.set(id, e); pending.delete(id); return e;
    })();
    pending.set(id, p); p.catch(() => pending.delete(id));
  }
  return p;
}
export const cachedEnv = (id: string) => cache.get(id) || null;

/** Read a sky picture: its brightness without the sun, the sun, and the sky and ground colors. */
/** A copy of the sky with everything brighter than `cut` (luminance) brought down to it. */
function withoutSun(tex: THREE.DataTexture, cut: number) {
  const img = tex.image as { data: ArrayLike<number> & { slice(): any }; width: number; height: number }; const d = img.data.slice() as Float32Array | Uint16Array;
  const half = d instanceof Uint16Array; const nc = Math.round(d.length / (img.width * img.height));
  const rd = (i: number) => (half ? THREE.DataUtils.fromHalfFloat(d[i]) : d[i]); const wr = (i: number, v: number) => { d[i] = half ? THREE.DataUtils.toHalfFloat(v) : v; };
  for (let k = 0; k < d.length; k += nc) {
    const r = rd(k), g = rd(k + 1), b = rd(k + 2); const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (!(l > cut)) continue; const f = cut / l; wr(k, r * f); wr(k + 1, g * f); wr(k + 2, b * f);
  }
  const t = new THREE.DataTexture(d, img.width, img.height, tex.format as THREE.PixelFormat, tex.type);
  Object.assign(t, { mapping: tex.mapping, flipY: tex.flipY, colorSpace: tex.colorSpace, minFilter: tex.minFilter, magFilter: tex.magFilter, generateMipmaps: false }); t.needsUpdate = true; return t;
}
function analyzeSky(tex: THREE.DataTexture): Pick<EnvInfo, 'gain' | 'sun' | 'sky' | 'ground'> & { sunCut: number } {
  const img = tex.image as { data: ArrayLike<number>; width: number; height: number };
  const W = img.width, H = img.height, d = img.data; const half = d instanceof Uint16Array; const nc = Math.round(d.length / (W * H));
  // (an overflowed half float reads as infinity: count it as the largest one)
  const val = (i: number) => { const v = half ? THREE.DataUtils.fromHalfFloat(d[i]) : d[i]; return v > 65504 ? 65504 : v >= 0 ? v : 0; };
  const SW = 128, SH = 64; const L = new Float32Array(SW * SH), R = new Float32Array(SW * SH), G = new Float32Array(SW * SH), B = new Float32Array(SW * SH);
  for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) {
    // a 2 × 2 average around the sample, so a small sun is not missed
    let r = 0, g = 0, b = 0;
    for (let q = 0; q < 2; q++) for (let p = 0; p < 2; p++) {
      const x = Math.min(W - 1, Math.floor(((i + 0.25 + p * 0.5) / SW) * W)), y = Math.min(H - 1, Math.floor(((j + 0.25 + q * 0.5) / SH) * H));
      const k = (y * W + x) * nc; let pr = val(k), pg = val(k + 1), pb = val(k + 2);
      // a broken pixel (one channel thousands of times the others, as some skies have): take the dimmest channel
      const hi = Math.max(pr, pg, pb), lo = Math.min(pr, pg, pb), others = (pr + pg + pb - hi) / 2; if (hi > 4 && hi > 40 * (others + 0.005)) pr = pg = pb = lo;
      r += pr; g += pg; b += pb;
    }
    const n = j * SW + i; R[n] = Math.max(0, r / 4); G[n] = Math.max(0, g / 4); B[n] = Math.max(0, b / 4); L[n] = 0.2126 * R[n] + 0.7152 * G[n] + 0.0722 * B[n];
  }
  // which way up the rows are: the half with more light is the sky
  const rowLat = (j: number, up: boolean) => ((j + 0.5) / SH - 0.5) * Math.PI * (up ? 1 : -1);
  let top = 0, bot = 0;
  for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) { if (j < SH / 2) bot += L[j * SW + i]; else top += L[j * SW + i]; }
  const up = top >= bot;   // true: the last rows are the top of the sky (v grows upward)
  // the brightness without the sun: the luminance clipped at the 99.7th percentile (the sun's few cells), averaged over the sphere
  const sorted = Array.from(L).sort((a, b) => a - b); const clip = Math.max(1e-4, sorted[Math.floor(sorted.length * 0.997)]);
  let sum = 0, wsum = 0, mean = 0; const sky = [0, 0, 0], gnd = [0, 0, 0]; let ws = 0, wg = 0;
  for (let j = 0; j < SH; j++) {
    const lat = rowLat(j, up); const w = Math.cos(lat);
    for (let i = 0; i < SW; i++) {
      const n = j * SW + i; const s = Math.min(1, clip / Math.max(L[n], 1e-6));
      sum += Math.min(L[n], clip) * w; mean += L[n] * w; wsum += w;
      const c = lat >= 0 ? sky : gnd; c[0] += R[n] * s * w; c[1] += G[n] * s * w; c[2] += B[n] * s * w; if (lat >= 0) ws += w; else wg += w;
    }
  }
  const avg = sum / wsum; mean /= wsum;
  const gain = THREE.MathUtils.clamp(studioLum() / Math.max(avg, 1e-4), 0.25, 4);
  // the sun: the brightest spot (3 × 3 cells), when it stands far above the rest and is above the horizon
  let best = -1, bi = 0, bj = 0;
  for (let j = 1; j < SH - 1; j++) for (let i = 0; i < SW; i++) {
    let s = 0; for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) s += L[(j + q) * SW + ((i + p + SW) % SW)];
    if (s > best) { best = s; bi = i; bj = j; }
  }
  let sun: EnvInfo['sun'] = null;
  const lat = rowLat(bj, up);
  if (best / 9 > avg * 12 && lat > -0.05) {
    let r = 0, g = 0, b = 0; for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) { const n = (bj + q) * SW + ((bi + p + SW) % SW); r += R[n]; g += G[n]; b += B[n]; }
    const m = Math.max(r, g, b, 1e-6);
    // the direction three.js reads this pixel from (its equirectangular mapping: u = atan(z, x) / 2π + 0.5)
    const phi = ((bi + 0.5) / SW - 0.5) * Math.PI * 2;
    sun = { dir: new THREE.Vector3(Math.cos(lat) * Math.cos(phi), Math.sin(lat), Math.cos(lat) * Math.sin(phi)).normalize(), color: new THREE.Color(r / m, g / m, b / m) };
  }
  const norm = (c: number[]) => { const m = Math.max(c[0], c[1], c[2], 1e-6); return new THREE.Color(c[0] / m, c[1] / m, c[2] / m); };
  void ws; void wg;
  // with a sun, pixels brighter than a few times the brightest of the rest are the sun's
  const sunCut = sun ? clip * 3 : 0;
  return { gain, sun, sky: norm(sky), ground: norm(gnd), sunCut, stats: { avg, mean, peak: best / 9, up } } as any;
}

/** What the rig needs to know; each view fills it from its own settings. */
export interface LightOpts {
  /** Where the sun shines from, in world space (unit). */
  sunDir: THREE.Vector3;
  /** Sun strength (the Sun slider), the environment's strength, and the flat sky/ground fill (Roblox's outdoor ambient). */
  sun: number; envIntensity: number; fill: number;
  /** The environment's turn around the vertical axis, in radians. */
  envRot: number;
  /** The sun casts shadows, and how soft they are (0 sharp – 1 very soft). */
  shadows: boolean; softness: number;
  /** Bring a dim or bright sky to the studio's level. */
  balance: boolean;
  /** Tint the sun with the sky's sun color (when the sky has one). */
  sunColor: boolean;
  /** Behind the model: the sky picture (blurred this much) or a flat color. `toneMapped`: the view puts the
   *  background through the tone curve too (the painter's post-processing does), so the color is adjusted to still
   *  come out as picked. */
  background: { sky: boolean; blur: number; color: string; toneMapped?: boolean; tone?: string; exposure?: number };
}
/** The defaults every view starts from. */
export const LIGHT_DEFAULTS = { sun: 3.2, envIntensity: 0.8, tone: 'neutral', shadows: true, softness: 0.45, balance: true, sunColor: true, sunFromSky: true };

/** Shadows on (once, for the shared renderer). Turning a light's shadow on or off later recompiles only what needs it. */
let shadowsReady = false;
function readyShadows() { if (shadowsReady) return; shadowsReady = true; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; }

export class LightRig {
  readonly sun = new THREE.DirectionalLight(0xffffff, 1);
  readonly fill = new THREE.HemisphereLight(0xffffff, 0x808080, 0);
  private e: EnvInfo | null = null;
  /** The environment in use (the studio until another is set; made when first needed, once the renderer exists). */
  get env(): EnvInfo { return (this.e ||= studioEnv()); }
  private bgColor = new THREE.Color();
  /** `radius`: how far the lit things reach from the center (the shadow covers that much). */
  constructor(readonly scene: THREE.Scene, private radius = 1.9) {
    const s = this.sun; s.castShadow = true; scene.add(s, s.target, this.fill);
    s.shadow.mapSize.set(2048, 2048);
    const c = s.shadow.camera; c.left = c.bottom = -radius; c.right = c.top = radius; c.near = 0.1; c.far = radius * 4 + 2; c.updateProjectionMatrix();
    s.shadow.bias = -0.0004; s.shadow.normalBias = 0.012 * radius;
  }
  setEnv(e: EnvInfo) { this.e = e; }
  /** The sky's sun in world space once the environment is turned by `rot` radians (null: the sky has none). */
  skySun(rot: number) { const s = this.env.sun; return s ? s.dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), rot) : null; }
  apply(o: LightOpts) {
    readyShadows();   // (the renderer exists by the time anything is drawn, not when the module loads)
    const sc = this.scene; const e = this.env; const gain = o.balance ? e.gain : 1;
    sc.environment = e.env; (sc as any).environmentIntensity = o.envIntensity * gain;
    sc.environmentRotation.set(0, o.envRot, 0); sc.backgroundRotation.set(0, o.envRot, 0);
    if (o.background.sky && e.bg) { sc.background = e.bg; sc.backgroundBlurriness = o.background.blur; (sc as any).backgroundIntensity = o.envIntensity * gain; }
    else { const b = o.background; this.bgColor.set(b.color); if (b.toneMapped) untone(this.bgColor, b.tone || 'neutral', (b.exposure ?? 1) * toneGain(b.tone || 'neutral')); sc.background = this.bgColor; }
    // the sun: its color from the sky's sun (or white), far enough out to cover everything in the shadow
    const s = this.sun; s.intensity = o.sun;
    if (o.sunColor && e.sun) s.color.copy(e.sun.color).lerp(new THREE.Color(1, 1, 1), 0.35); else s.color.setRGB(1, 1, 1);
    s.position.copy(o.sunDir).normalize().multiplyScalar(this.radius * 2 + 1); s.target.position.set(0, 0, 0); s.target.updateMatrixWorld();
    s.castShadow = o.shadows && o.sun > 0.001;
    // softness: a wider filter (and a slightly smaller map, which blurs too)
    s.shadow.radius = 1 + o.softness * 7; (s.shadow as any).blurSamples = 8 + Math.round(o.softness * 16);
    // the fill: the sky's color from above, the ground's from below
    this.fill.intensity = o.fill; this.fill.color.copy(e.sky); this.fill.groundColor.copy(e.ground).multiplyScalar(0.6);
  }
}
// ---- the tone curves in JS (as three.js has them), to find the color that comes out of a curve as a given one
function aces(c: number[], e: number) {
  const v = c.map((x) => (x * e) / 0.6);
  const i = [0.59719 * v[0] + 0.35458 * v[1] + 0.04823 * v[2], 0.076 * v[0] + 0.90834 * v[1] + 0.01566 * v[2], 0.0284 * v[0] + 0.13383 * v[1] + 0.83777 * v[2]];
  const f = i.map((x) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081));
  return [1.60475 * f[0] - 0.53108 * f[1] - 0.07367 * f[2], -0.10208 * f[0] + 1.10813 * f[1] - 0.00605 * f[2], -0.00327 * f[0] - 0.07276 * f[1] + 1.07602 * f[2]].map((x) => Math.min(1, Math.max(0, x)));
}
function neutral(c: number[], e: number) {
  let v = c.map((x) => x * e); const x = Math.min(...v); const off = x < 0.08 ? x - 6.25 * x * x : 0.04; v = v.map((y) => y - off);
  const peak = Math.max(...v); const start = 0.76; if (peak < start) return v;
  const d = 1 - start; const np = 1 - (d * d) / (peak + d - start); v = v.map((y) => (y * np) / peak); const g = 1 - 1 / (0.15 * (peak - np) + 1);
  return v.map((y) => y * (1 - g) + np * g);
}
/** Change `c` (linear) so that after the tone curve it is what it was before (for a flat background color). */
function untone(c: THREE.Color, tone: string, exposure: number) {
  const f = tone === 'aces' ? aces : tone === 'neutral' ? neutral : null; if (!f) return c;
  // (a damped step, the square root: it settles on curves with a quadratic toe too)
  const t = [c.r, c.g, c.b]; const x = t.slice();
  for (let k = 0; k < 40; k++) { const y = f(x, exposure); for (let i = 0; i < 3; i++) x[i] = Math.min(20, Math.max(0, x[i] * Math.sqrt((t[i] + 1e-5) / (y[i] + 1e-5)))); }
  return c.setRGB(x[0], x[1], x[2]);
}
/** Exposure 1 means the same midtone brightness on every curve: three.js's ACES brightens by 1/0.6 inside the curve,
 *  so Neutral and AgX get that lift here (otherwise picking them makes everything look a third darker). */
export const toneGain = (tone: string) => (tone === 'neutral' || tone === 'agx' ? 1 / 0.6 : 1);
/** The tone curve and exposure (the renderer is shared, so this is the same for every view). */
export function applyTone(tone: string, exposure: number) {
  exposure *= toneGain(tone);
  renderer.toneMapping = ({ none: THREE.NoToneMapping, aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping } as Record<string, THREE.ToneMapping>)[tone] ?? THREE.NeutralToneMapping;
  renderer.toneMappingExposure = exposure;
}
/** Sun angles (the viewport's sunAz in radians, sunEl in degrees) for a world direction. */
export function sunAngles(dir: THREE.Vector3, rot = 0) { return { az: Math.atan2(dir.x, dir.z) - rot, el: THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1))) }; }
