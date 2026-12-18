// The Starter library: animations, effects, VFX and easing curves that come with the app. Sizes are for a 256 px composition
// and grow with yours. It is made from this file at startup and never saved; "Copy to my library" makes one your own.
import { EASES, cloneEase, graphEase } from '@forge/motion/core/easing';
import { newLayer } from '@forge/motion/core/model/project';
import { deep } from '@forge/motion/core/util';
import { setBuiltin, type AnimPreset, type FxPreset, type LibItem, type LibKind } from '../io/library';
import { FX_PRESETS } from '../ui/properties/asset-pickers';
import { applyPtPreset } from '../ui/properties/section-particles';

const E = (e: any) => (typeof e === 'string' ? cloneEase(EASES[e]) : cloneEase(e));
const OUT = [0.16, 1, 0.3, 1], IN = [0.7, 0, 0.84, 0], SNAP = [0.2, 0, 0, 1];
/** Keys as [time, value, easing to the next]. */
const keys = (...k: [number, any, any?][]) => k.map(([t, v, e]) => ({ t, v, e: E(e ?? 'smooth') }));
type Track = AnimPreset['props'][string];
const mul = (...k: [number, any, any?][]): Track => ({ how: 'mul', ref: [100, 100], k: keys(...k.map(([t, v, e]) => [t, Array.isArray(v) ? v : [v, v], e] as [number, any, any])) });
const add = (...k: [number, any, any?][]): Track => ({ how: 'add', ref: Array.isArray(k[0][1]) ? [0, 0] : 0, k: keys(...k), px: Array.isArray(k[0][1]) });
const op = (...k: [number, any, any?][]): Track => ({ how: 'set', ref: 100, k: keys(...k) });
const anim = (props: AnimPreset['props'], o: Partial<AnimPreset> = {}): AnimPreset => ({ props, duration: Math.max(0, ...Object.values(props).flatMap((p) => p.k.map((k) => k.t))), ...o });
const loop = (mods: Record<string, any[]>): AnimPreset => ({ props: {}, mods, duration: 0 });
const words = (shape: string, ease: string, text: Record<string, any>, start: Track | null, more: Record<string, Track> = {}, order = 'forward'): AnimPreset =>
  anim({ ...(start ? { taStart: { ...start, px: true } } : {}), ...more }, { textAnim: { on: true, shape, order, ease }, text: { taStart: 0, taEnd: 100, taOffset: 0, taOpacity: 100, taPos: [0, 0], taScale: 100, taRot: 0, ...text } });
const range = (d: number, from = -20): Track => ({ how: 'set', ref: 0, k: keys([0, from, 'linear'], [d, 100, 'linear']) });

const ANIMS: [string, string, AnimPreset, string?][] = [
  ['Enter', 'Pop in', anim({ scale: mul([0, 0, OUT], [0.2, 118, 'smooth'], [0.34, 94], [0.45, 100]), opacity: op([0, 0, 'linear'], [0.08, 100]) })],
  ['Enter', 'Elastic in', anim({ scale: mul([0, 0, 'elastic'], [0.9, 100]) })],
  ['Enter', 'Drop and bounce', anim({ position: add([0, [0, -190], 'bounce'], [0.8, [0, 0]]), opacity: op([0, 0, 'linear'], [0.06, 100]) })],
  ['Enter', 'Slide in from the left', anim({ position: add([0, [-190, 0], OUT], [0.5, [0, 0]]), opacity: op([0, 0, 'linear'], [0.12, 100]) }, { mblur: true })],
  ['Enter', 'Slide in from the right', anim({ position: add([0, [190, 0], OUT], [0.5, [0, 0]]), opacity: op([0, 0, 'linear'], [0.12, 100]) }, { mblur: true })],
  ['Enter', 'Rise and fade in', anim({ position: add([0, [0, 46], OUT], [0.5, [0, 0]]), opacity: op([0, 0, OUT], [0.4, 100]) })],
  ['Enter', 'Spin in', anim({ rotation: add([0, -360, OUT], [0.6, 0]), scale: mul([0, 0, OUT], [0.6, 100]) }, { mblur: true })],
  ['Enter', 'Stretch in', anim({ scale: mul([0, [0, 160], OUT], [0.2, [130, 72]], [0.34, [92, 108]], [0.48, 100]) })],
  ['Enter', 'Stamp', anim({ scale: mul([0, 320, IN], [0.16, 88, 'easeOut'], [0.28, 100]), opacity: op([0, 0, 'linear'], [0.14, 100]), rotation: add([0, -18, IN], [0.16, 0]) }, { mblur: true })],
  ['Enter', 'Fade in', anim({ opacity: op([0, 0], [0.5, 100]) })],
  ['Exit', 'Pop out', anim({ scale: mul([0, 100, 'easeOut'], [0.12, 115, IN], [0.32, 0]) })],
  ['Exit', 'Slide out to the right', anim({ position: add([0, [0, 0], IN], [0.4, [200, 0]]), opacity: op([0, 100, 'linear'], [0.28, 100, 'linear'], [0.4, 0]) }, { mblur: true })],
  ['Exit', 'Sink and fade out', anim({ position: add([0, [0, 0], IN], [0.4, [0, 46]]), opacity: op([0, 100, IN], [0.4, 0]) })],
  ['Exit', 'Grow and fade out', anim({ scale: mul([0, 100, OUT], [0.5, 190]), opacity: op([0, 100, 'linear'], [0.5, 0]) })],
  ['Exit', 'Fade out', anim({ opacity: op([0, 100], [0.5, 0]) })],
  ['Hits', 'Hit shake', anim({ position: add([0, [0, 0], 'linear'], [0.04, [-14, 5], 'linear'], [0.09, [12, -6], 'linear'], [0.14, [-9, 4], 'linear'], [0.2, [6, -3], 'linear'], [0.27, [-3, 1], 'linear'], [0.34, [0, 0]]) })],
  ['Hits', 'Squash', anim({ scale: mul([0, 100, 'easeOut'], [0.08, [132, 68], 'smooth'], [0.2, [86, 116]], [0.32, [106, 94]], [0.42, 100]) })],
  ['Hits', 'Jump', anim({ scale: mul([0, 100], [0.12, [118, 80], 'easeOut'], [0.24, [88, 116]], [0.5, [100, 100], 'easeIn'], [0.64, [120, 78], 'easeOut'], [0.78, 100]), position: add([0.12, [0, 0], 'easeOut'], [0.38, [0, -70], 'easeIn'], [0.64, [0, 0]]) })],
  ['Hits', 'Coin flip', anim({ scale: mul([0, 100, 'easeIn'], [0.12, [0, 100], 'easeOut'], [0.24, [-100, 100], 'easeIn'], [0.36, [0, 100], 'easeOut'], [0.48, 100]) })],
  ['Hits', 'Attention wiggle', anim({ rotation: add([0, 0], [0.08, -12], [0.2, 11], [0.32, -8], [0.44, 5], [0.56, 0]) })],
  ['Loops', 'Float', loop({ position: [{ type: 'pulse', freq: 0.5, amount: 8, phase: 0, axis: 'y', px: true }] })],
  ['Loops', 'Breathe', loop({ scale: [{ type: 'pulse', freq: 1, amount: 7, phase: 0 }] })],
  ['Loops', 'Spin', loop({ rotation: [{ type: 'spin', rate: 180 }] })],
  ['Loops', 'Sway', loop({ rotation: [{ type: 'pulse', freq: 1, amount: 12, phase: 0 }] })],
  ['Loops', 'Glow pulse (opacity)', loop({ opacity: [{ type: 'pulse', freq: 1, amount: 40, phase: 180 }] })],
  ['Loops', 'Nervous shake', loop({ position: [{ type: 'wiggle', freq: 14, amount: 5, seed: 1, px: true }], rotation: [{ type: 'wiggle', freq: 12, amount: 4, seed: 2 }] })],
  ['Loops', 'Handheld drift', loop({ position: [{ type: 'wiggle', freq: 1.2, amount: 10, seed: 3, px: true }], rotation: [{ type: 'wiggle', freq: 0.9, amount: 3, seed: 5 }] })],
  ['Loops', 'Jelly', loop({ scale: [{ type: 'pulse', freq: 2, amount: 8, phase: 0, axis: 'x' }, { type: 'pulse', freq: 2, amount: 8, phase: 180, axis: 'y' }] })],
  ['Text', 'Typewriter', words('square', 'linear', { taOpacity: 0 }, range(0.8, 0))],
  ['Text', 'Letters rise', words('soft', 'easeOut', { taOpacity: 0, taPos: [0, 30] }, range(0.9))],
  ['Text', 'Letters pop', words('soft', 'overshoot', { taOpacity: 0, taScale: 0 }, range(0.9))],
  ['Text', 'Letters drop', words('soft', 'overshoot', { taOpacity: 0, taPos: [0, -44], taRot: -14 }, range(0.9))],
  ['Text', 'Letters spin in', words('soft', 'easeOut', { taOpacity: 0, taRot: 180, taScale: 30 }, range(0.9))],
  ['Text', 'Scramble in', words('soft', 'overshoot', { taOpacity: 0, taScale: 170 }, range(0.8), {}, 'random')],
  ['Text', 'Wave', words('bump', 'linear', { taStart: 0, taEnd: 35, taPos: [0, -18] }, null, { taOffset: { how: 'set', ref: 0, px: true, k: keys([0, -40, 'linear'], [1.4, 105, 'linear']) } })],
];

const v = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).map(([k, x]) => [k, x?.k ? x : { v: x }]));
const fx = (names: string[], props: Record<string, any>, extra?: Record<string, any>, o: Partial<FxPreset> = {}): FxPreset => ({ fx: Object.fromEntries(names.map((n) => [n, true])), props: v(props), ...(extra ? { extra } : {}), ...o });
const kf = (...k: [number, any, any?][]) => ({ v: deep(k[0][1]), k: keys(...k) });
const FIRE = { gmAmt: 100, gmLow: [120, 10, 0, 0], gmMid: [255, 96, 16, 1], gmHigh: [255, 246, 190, 1] };
const EFFECTS: [string, string, FxPreset, string?][] = [
  ['Elements', 'Fire', fx(['noise', 'gmap', 'displace', 'glow'], { nzAmt: 100, nzScale: 34, nzContrast: 150, nzBright: 14, nzSpeed: 1, nzDrift: [0, -90], ...FIRE, dpAmt: 12, dpScale: 38, dpSpeed: 1, dpDrift: [0, -110], glowColor: [255, 110, 30, 1], glowSize: 22, glowStrength: 120 }, { noise: { mode: 'paint', type: 'billow', octaves: 3, seed: 1, loop: true }, displace: { octaves: 2, seed: 1, loop: true } })],
  ['Elements', 'Magic energy', fx(['noise', 'gmap', 'displace', 'glow'], { nzAmt: 100, nzScale: 46, nzContrast: 150, nzBright: -4, nzSpeed: 1.2, nzDrift: [0, 0], gmAmt: 100, gmLow: [40, 10, 120, 0.4], gmMid: [130, 70, 255, 1], gmHigh: [235, 225, 255, 1], dpAmt: 7, dpScale: 44, dpSpeed: 1.2, dpDrift: [0, 0], glowColor: [140, 90, 255, 1], glowSize: 24, glowStrength: 150 }, { noise: { mode: 'paint', type: 'ridged', octaves: 4, seed: 4, loop: true }, displace: { octaves: 2, seed: 3, loop: true } })],
  ['Elements', 'Ice', fx(['noise', 'gmap', 'iglow', 'glow'], { nzAmt: 100, nzScale: 60, nzContrast: 140, nzBright: 12, nzSpeed: 0, nzDrift: [0, 0], gmAmt: 100, gmLow: [60, 130, 220, 1], gmMid: [150, 215, 255, 1], gmHigh: [255, 255, 255, 1], iglowColor: [255, 255, 255, 1], iglowSize: 9, iglowStrength: 150, glowColor: [120, 200, 255, 1], glowSize: 14, glowStrength: 90 }, { noise: { mode: 'paint', type: 'ridged', octaves: 5, seed: 8, loop: true } })],
  ['Elements', 'Lava', fx(['noise', 'gmap', 'glow'], { nzAmt: 100, nzScale: 52, nzContrast: 210, nzBright: -12, nzSpeed: 0.5, nzDrift: [8, 6], gmAmt: 100, gmLow: [36, 14, 14, 1], gmMid: [196, 40, 8, 1], gmHigh: [255, 214, 90, 1], glowColor: [255, 80, 10, 1], glowSize: 16, glowStrength: 90 }, { noise: { mode: 'paint', type: 'ridged', octaves: 4, seed: 12, loop: true } })],
  ['Elements', 'Smoky', fx(['noise', 'displace', 'blur'], { nzAmt: 100, nzScale: 42, nzContrast: 190, nzBright: 16, nzSpeed: 0.8, nzDrift: [0, -34], dpAmt: 20, dpScale: 56, dpSpeed: 0.8, dpDrift: [0, -34], blurAmt: 4, blurAspect: 100 }, { noise: { mode: 'cut', type: 'billow', octaves: 4, seed: 2, loop: true } })],
  ['Elements', 'Water wobble', fx(['displace'], { dpAmt: 9, dpScale: 48, dpSpeed: 1.4, dpDrift: [0, 0] })],
  ['Elements', 'Dissolve away', fx(['noise'], { nzLevel: kf([0, 0, 'linear'], [1, 100, 'linear']), nzScale: 34, nzContrast: 150, nzBright: 0, nzSpeed: 0, nzSoft: 8, nzEdge: [255, 150, 40, 1] }, { noise: { mode: 'dissolve', type: 'soft', octaves: 4, seed: 3, loop: false } })],
  ['Elements', 'Appear from dust', fx(['noise'], { nzLevel: kf([0, 100, 'linear'], [0.9, 0, 'linear']), nzScale: 22, nzContrast: 160, nzBright: 0, nzSpeed: 0, nzSoft: 6, nzEdge: [120, 220, 255, 1] }, { noise: { mode: 'dissolve', type: 'soft', octaves: 5, seed: 7, loop: false } })],
  ['Motion', 'Sword trail', fx(['echo'], { ecCount: 36, ecGap: 0.16, ecFade: 92, ecColor: [120, 200, 255, 1] }, undefined, { mblur: true }), 'A smooth, unbroken trail: put it on a blade and turn it fast'],
  ['Motion', 'Ghost copies', fx(['echo'], { ecCount: 5, ecGap: 2, ecFade: 62, ecColor: [170, 120, 255, 0.7] })],
  ['Motion', 'Speed blur', { fx: {}, props: {}, mblur: true }, 'Switches the layer’s motion blur on'],
  ['Screen', 'Glitch', fx(['chroma', 'displace'], { chAmt: kf([0, 0, 'hold'], [0.1, 9, 'hold'], [0.2, 2, 'hold'], [0.4, 12, 'hold'], [0.5, 0, 'hold'], [0.9, 7, 'hold'], [1, 0, 'hold']), chAngle: 8, dpAmt: kf([0, 0, 'hold'], [0.1, 16, 'hold'], [0.2, 0, 'hold'], [0.4, 24, 'hold'], [0.5, 0, 'hold']), dpScale: 22, dpSpeed: 9, dpDrift: [0, 400] }, { displace: { octaves: 1, seed: 5, loop: false } })],
  ['Screen', 'Hologram', fx(['tint', 'chroma', 'glow'], { tiAmt: 70, tiColor: [90, 220, 255, 1], chAmt: 2, chAngle: 0, glowColor: [60, 190, 255, 1], glowSize: 18, glowStrength: 130 }, undefined, { blend: 'add' })],
  ['Screen', 'Hit flash', fx(['tint'], { tiAmt: kf([0, 100, 'linear'], [0.28, 0, 'linear']), tiColor: [255, 255, 255, 1] })],
  ['Screen', 'Damage flash (red)', fx(['tint'], { tiAmt: kf([0, 90, 'linear'], [0.35, 0, 'linear']), tiColor: [255, 40, 40, 1] })],
  ['Screen', 'Old photo', fx(['gmap', 'adjust'], { gmAmt: 80, gmLow: [45, 28, 18, 1], gmMid: [170, 128, 88, 1], gmHigh: [255, 240, 214, 1], hsHue: 0, hsSat: 0, hsBright: 0, hsContrast: 10 })],
  ['Screen', 'Golden', fx(['gmap', 'iglow', 'shadow'], { gmAmt: 100, gmLow: [110, 60, 8, 1], gmMid: [236, 168, 36, 1], gmHigh: [255, 244, 170, 1], iglowColor: [255, 250, 200, 1], iglowSize: 8, iglowStrength: 110, shColor: [80, 40, 0, 0.5], shOffset: [0, 4], shBlur: 6 })],
];

/* ───────── VFX: ready-made groups of layers, in a 256 × 256 composition around its middle ───────── */
const solid = (c: number[]) => ({ type: 'solid', color: c, stops: [[0, [255, 255, 255, 1]], [1, [0, 0, 0, 1]]], angle: 90 });
/** A radial gradient that ends at the edge of a round shape (a gradient's own end is the corner of its box). */
const radial = (...stops: [number, number[]][]) => ({ type: 'radial', color: stops[0][1], stops: stops.map(([o, c]) => [o * Math.SQRT1_2, c]), angle: 0 });
const set = (L, o: Record<string, any>) => { for (const k in o) L.props[k] = o[k]?.k ? o[k] : { v: o[k] }; return L; };
const shape = (kind: string, name: string, props: Record<string, any>, o: Record<string, any> = {}) => set(newLayer('shape', { name, kind, ...o }), { position: [128, 128], ...props });
const parts = (preset: string, name: string, pt: Record<string, any> = {}, props: Record<string, any> = {}, o: Record<string, any> = {}) => { const L = newLayer('particles', { name, blend: 'add', ...o }); applyPtPreset(L, preset); Object.assign(L.pt, pt); return set(L, { position: [128, 128], ...props }); };
const s2 = (...k: [number, number, any?][]) => kf(...k.map(([t, x, e]) => [t, [x, x], e] as [number, any, any]));
const withFx = (L, names: string[], props: Record<string, any>, extra: Record<string, any> = {}) => { L.fx = Object.fromEntries(names.map((n) => [n, true])); Object.assign(L, extra); return set(L, props); };
const glow = (c: number[], size: number, strength: number) => ({ glowColor: c, glowSize: size, glowStrength: strength });

const VFX: [string, string, number, () => any[], string?][] = [
  ['Combat', 'Explosion', 1.2, () => [
    parts('comets', 'Sparks', { count: 26 }, { ptSpeed: 520, ptGravity: 260, ptLife: 0.8 }),
    shape('ellipse', 'Flash', { size: [150, 150], fill: radial([0, [255, 255, 255, 1]], [0.35, [255, 226, 140, 0.85]], [1, [255, 160, 40, 0]]), scale: s2([0, 30, OUT], [0.1, 190], [0.3, 60]), opacity: kf([0, 100, 'linear'], [0.1, 100, 'linear'], [0.3, 0]) }, { blend: 'add' }),
    withFx(shape('ellipse', 'Fireball', { size: [120, 120], fill: radial([0, [255, 255, 255, 1]], [0.65, [200, 200, 200, 1]], [1, [90, 90, 90, 0]]), scale: s2([0, 20, OUT], [0.3, 120, 'easeOut'], [0.8, 150]), opacity: kf([0, 100, 'linear'], [0.35, 100, 'smooth'], [0.8, 0]) }, { blend: 'add' }), ['noise', 'displace', 'gmap'], { nzAmt: 100, nzScale: 40, nzContrast: 190, nzBright: kf([0, 34, 'linear'], [0.8, -34]), nzSpeed: 1.6, nzDrift: [0, -30], ...FIRE, dpAmt: 26, dpScale: 50, dpSpeed: 1.6, dpDrift: [0, -30] }, { noise: { mode: 'shade', type: 'billow', octaves: 4, seed: 3, loop: false }, displace: { octaves: 3, seed: 2, loop: false } }),
    shape('ellipse', 'Shockwave', { size: [110, 110], fill: { ...solid([0, 0, 0, 0]), type: 'none' }, stroke: solid([255, 214, 150, 1]), strokeWidth: kf([0, 18, OUT], [0.5, 0]), scale: s2([0, 10, OUT], [0.5, 210]) }, { blend: 'add' }),
    parts('smoke', 'Smoke', { mode: 'burst', count: 16, start: 0.12, burstLen: 0.1, prewarm: false, drag: 3 }, { ptSpeed: 170, ptSpread: 360, ptLife: 1, ptSize: 34, ptSizeEnd: 84, ptColor: [120, 104, 96, 0.7], ptColorEnd: [50, 46, 48, 0] }, { blend: 'normal' }),
  ]],
  ['Combat', 'Impact', 0.5, () => [
    parts('hit', 'Sparks', { count: 14 }, { ptSpeed: 560 }),
    shape('burst', 'Star', { rays: 9, inner: 12, outer: 92, rayWidth: 34, fill: solid([255, 255, 255, 1]), scale: s2([0, 20, OUT], [0.1, 110], [0.28, 20]), rotation: kf([0, -14, OUT], [0.28, 10]), opacity: kf([0, 100, 'linear'], [0.12, 100, 'linear'], [0.28, 0]) }, { blend: 'add', rayTip: 'point' }),
    shape('ellipse', 'Ring', { size: [100, 100], fill: { ...solid([0, 0, 0, 0]), type: 'none' }, stroke: solid([255, 222, 120, 1]), strokeWidth: kf([0, 14, OUT], [0.36, 0]), scale: s2([0, 20, OUT], [0.36, 150]) }, { blend: 'add' }),
  ]],
  ['Combat', 'Slash', 0.5, () => [
    withFx(shape('crescent', 'Blade', { size: [120, 200], sh_crescent_thick: 17, sh_crescent_cut: 108, fill: { type: 'linear', color: [255, 255, 255, 1], angle: 0, stops: [[0, [90, 190, 255, 0]], [0.55, [140, 215, 255, 0.9]], [1, [255, 255, 255, 1]]] }, rotation: kf([0, -130, OUT], [0.26, 60]), scale: s2([0, 70, OUT], [0.2, 112]), opacity: kf([0, 0, 'linear'], [0.04, 100, 'linear'], [0.16, 100, 'linear'], [0.36, 0]) }, { blend: 'add', mblur: true }), ['echo', 'glow'], { ecCount: 24, ecGap: 0.14, ecFade: 84, ecColor: [70, 160, 255, 0.8], ...glow([70, 160, 255, 1], 22, 160) }),
    parts('hit', 'Sparks', { count: 10, start: 0.1 }, { ptSpeed: 420, ptSpread: 120, ptDir: 70, ptColor: [220, 245, 255, 1], ptColorEnd: [90, 180, 255, 0] }),
  ]],
  ['Combat', 'Shockwave', 0.8, () => [0, 1, 2].map((i) => withFx(shape('ellipse', `Ring ${i + 1}`, { size: [110, 110], fill: { ...solid([0, 0, 0, 0]), type: 'none' }, stroke: solid([190, 235, 255, 1]), strokeWidth: kf([i * 0.1, 16 - i * 4, OUT], [i * 0.1 + 0.55, 0]), scale: s2([i * 0.1, 5, OUT], [i * 0.1 + 0.55, 205]), opacity: kf([0, i ? 0 : 100, 'hold'], [i * 0.1 + 0.001, 100]) }, { blend: 'add' }), ['glow', 'displace'], { ...glow([90, 190, 255, 1], 16, 130), dpAmt: 4, dpScale: 40, dpSpeed: 2, dpDrift: [0, 0] }))],
  ['Combat', 'Dust puff', 0.9, () => [parts('smoke', 'Dust', { mode: 'burst', count: 18, burstLen: 0.06, prewarm: false, drag: 4, wander: 6, emitter: 'line' }, { position: [128, 170], ptSpeed: 210, ptDir: 0, ptSpread: 190, ptGravity: -30, ptLife: 0.8, ptSize: 18, ptSizeEnd: 58, ptEmit: 14, ptColor: [214, 196, 168, 0.75], ptColorEnd: [190, 172, 150, 0] }, { blend: 'normal' })]],
  ['Elements', 'Campfire', 2, () => [
    parts('fire', 'Embers', { rate: 16, trail: 0.06, wander: 16 }, { position: [128, 190], ptSpeed: 110, ptSize: 5, ptSizeEnd: 1, ptLife: 1.3, ptEmit: 22 }),
    withFx(parts('flames', 'Flames', { rate: 46 }, { position: [128, 196], ptSpeed: 120, ptLife: 0.85, ptSize: 62, ptEmit: 20 }), ['displace', 'glow'], { dpAmt: 13, dpScale: 36, dpSpeed: 1.4, dpDrift: [0, -120], ...glow([255, 90, 20, 1], 34, 90) }),
  ]],
  ['Elements', 'Smoke column', 2, () => [withFx(parts('smoke', 'Smoke', { rate: 16 }, { position: [128, 214], ptSpeed: 95, ptLife: 1.8, ptSize: 30, ptSizeEnd: 104 }, { blend: 'normal' }), ['displace'], { dpAmt: 14, dpScale: 60, dpSpeed: 0.8, dpDrift: [0, -50] })]],
  ['Elements', 'Electric arc', 1, () => [0, 1].map((i) => withFx(shape('rect', `Arc ${i + 1}`, { size: [200, 3 - i], fill: solid([255, 255, 255, 1]), opacity: i ? 70 : 100 }, { blend: 'add', displace: { octaves: 4, seed: 9 + i * 5, loop: true } }), ['displace', 'glow'], { dpAmt: 34, dpScale: 46, dpSpeed: 9, dpDrift: [0, 0], ...glow([80, 150, 255, 1], 20, 260) }))],
  ['Magic', 'Charge up', 1.5, () => [
    parts('charge', 'Energy', {}, { ptSpeed: 150 }),
    withFx(shape('ellipse', 'Core', { size: [64, 64], fill: radial([0, [255, 255, 255, 1]], [0.5, [150, 205, 255, 1]], [1, [60, 120, 255, 0]]), scale: s2([0, 30, 'smooth'], [1.2, 120, IN], [1.4, 0]) }, { blend: 'add', mods: { scale: [{ type: 'wiggle', freq: 9, amount: 9, seed: 2 }] } }), ['glow'], glow([60, 130, 255, 1], 34, 170)),
  ]],
  ['Magic', 'Portal', 2, () => [
    parts('swirl', 'Swirl', {}, {}),
    withFx(shape('ellipse', 'Rim', { size: [156, 156], fill: { ...solid([0, 0, 0, 0]), type: 'none' }, stroke: solid([196, 140, 255, 1]), strokeWidth: 9 }, { blend: 'add' }), ['displace', 'glow'], { dpAmt: 9, dpScale: 34, dpSpeed: 1.6, dpDrift: [0, 0], ...glow([130, 60, 255, 1], 26, 200) }),
    withFx(shape('ellipse', 'Depth', { size: [156, 156], fill: radial([0, [20, 4, 50, 1]], [0.8, [190, 120, 255, 1]], [1, [235, 210, 255, 1]]) }, { mods: { rotation: [{ type: 'spin', rate: 60 }] } }), ['noise', 'displace'], { nzAmt: 85, nzScale: 50, nzContrast: 190, nzBright: 0, nzSpeed: 1, nzDrift: [0, 0], dpAmt: 6, dpScale: 30, dpSpeed: 1, dpDrift: [0, 0] }, { noise: { mode: 'shade', type: 'ridged', octaves: 4, seed: 6, loop: true } }),
  ]],
  ['Magic', 'Healing', 2, () => [
    set(parts('sparkle', 'Pluses', { mode: 'stream', rate: 10, prewarm: true, shape: 'star', emitter: 'box', lifeVar: 0.3, fadeIn: 0.2 }, { position: [128, 170], ptSpeed: 70, ptSpread: 12, ptLife: 1.3, ptSize: 15, ptSizeEnd: 7, ptColor: [170, 255, 170, 1], ptColorEnd: [90, 255, 140, 0], ptEmit: 46, ptSpin: 60 }), {}),
    parts('fireflies', 'Motes', { rate: 14, wander: 14 }, { position: [128, 150], ptSpeed: 40, ptDir: 0, ptSpread: 30, ptEmit: 56, ptLife: 1.4, ptSize: 16 }),
    withFx(shape('ellipse', 'Light', { position: [128, 206], size: [150, 34], fill: radial([0, [190, 255, 190, 0.9]], [1, [70, 220, 110, 0]]) }, { blend: 'add', mods: { opacity: [{ type: 'pulse', freq: 1, amount: 30, phase: 180 }] } }), ['glow'], glow([70, 255, 120, 1], 26, 110)),
  ]],
  ['Magic', 'Level up burst', 1.4, () => [
    parts('sparkle', 'Stars', { count: 30, trail: 0.08 }, { ptSpeed: 420, ptLife: 1.1, ptSize: 18 }),
    withFx(shape('burst', 'Rays', { rays: 14, inner: 6, outer: 150, rayWidth: 46, fill: radial([0, [255, 246, 190, 1]], [1, [255, 190, 50, 0]]), rotation: kf([0, 0, 'linear'], [1.4, 50]), scale: s2([0, 0, OUT], [0.35, 100, 'smooth'], [1.4, 90]), opacity: kf([0, 100, 'linear'], [0.8, 90, 'smooth'], [1.4, 0]) }, { blend: 'add', rayTip: 'flat' }), ['glow'], glow([255, 180, 40, 1], 14, 90)),
    shape('ellipse', 'Ring', { size: [110, 110], fill: { ...solid([0, 0, 0, 0]), type: 'none' }, stroke: solid([255, 236, 150, 1]), strokeWidth: kf([0, 16, OUT], [0.6, 0]), scale: s2([0, 10, OUT], [0.6, 210]) }, { blend: 'add' }),
  ]],
  ['Magic', 'Sparkles', 2, () => [parts('sparkle', 'Sparkles', { mode: 'stream', rate: 9, prewarm: true, emitter: 'box', drag: 0, fadeIn: 0.3 }, { ptSpeed: 6, ptLife: 0.9, ptSize: 22, ptSizeEnd: 0, ptEmit: 80, ptSpin: 90 })]],
];
const CURVES: [string, any, string?][] = [
  ['Snappy', SNAP], ['Fast out', OUT], ['Fast in', IN],
  ['Soft bounce', graphEase('bounce', 2, 0.18)], ['Rubber', graphEase('elastic', 10, 0.62)],
  ['Wind up and overshoot', { p: [[0, 0, 0, 0, 0.1, 0], [0.22, -0.14, 0.14, -0.14, 0.34, -0.14], [0.66, 1.16, 0.54, 1.16, 0.78, 1.16], [1, 1, 0.88, 1, 1, 1]] }],
  ['Pause in the middle', { p: [[0, 0, 0, 0, 0.15, 0], [0.35, 0.5, 0.22, 0.5, 0.45, 0.5], [0.65, 0.5, 0.55, 0.5, 0.78, 0.5], [1, 1, 0.85, 1, 1, 1]] }],
  ['Four steps', { p: [0, 1, 2, 3, 4].flatMap((i) => { const x = i / 4, y = i / 4; return i === 0 ? [[0, 0, 0, 0, 0, 0]] : i === 4 ? [[1, 0.75, 1, 0.75, 1, 0.75], [1, 1, 1, 1, 1, 1]] : [[x, y - 0.25, x, y - 0.25, x, y - 0.25], [x, y, x, y, x, y]]; }) }],
];

export function buildStarter() {
  const items: LibItem[] = [], put = (kind: LibKind, group: string, name: string, o: Partial<LibItem>, note?: string) => items.push({ id: `st-${kind}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, kind, group, created: 0, note, ...o } as LibItem);
  for (const [group, name, duration, make, note] of VFX) put('graphic', group, name, { data: { w: 256, h: 256, fps: 30, duration, layers: make(), box: [64, 64, 128, 128] } }, note);
  for (const [group, name, a, note] of ANIMS) put('anim', group, name, { anim: a }, note);
  for (const [group, name, f, note] of EFFECTS) put('fx', group, name, { fx: f }, note);
  for (const k in FX_PRESETS) { const p = FX_PRESETS[k]; put('fx', 'Looks', p.label, { fx: { fx: Object.fromEntries(p.fx.map((n) => [n, true])), props: v(p.v({ props: {} })) } }); }
  for (const it of items) if (it.kind === 'fx' && it.fx!.props.glowColor && ['Neon', 'Energy (hot core)'].includes(it.name)) it.fx!.props.glowColor = { v: '@fill' };
  for (const [name, ease, note] of CURVES) put('ease', 'Curves', name, { ease }, note);
  setBuiltin({ id: 'starter', name: 'Starter', builtin: true, items, groups: ['Combat', 'Elements', 'Magic', 'Enter', 'Exit', 'Hits', 'Loops', 'Text', 'Motion', 'Screen', 'Looks', 'Curves'] });
}
