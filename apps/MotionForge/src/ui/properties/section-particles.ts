import { commit } from '../../core/history';
import { Assets } from '../../core/model/project';
import { PD } from '../../core/model/schema';
import { deep, h } from '../../core/util';
import { PT_PROPS } from '../../render/effects';
import { PT_SHAPES, ptCfg } from '../../render/particles';
import { dd } from '../components/dropdown-field';
import { numInput } from '../components/number-input';
import { pickParticleSprite } from './asset-pickers';
import { Props } from './panel';
import { ensureProps, tipBox } from './section-effects';
import { View } from '../../view/viewport';


/* ---- Particles ---- */
export const PT_PRESETS = {
  sparkle: { label: 'Sparkle burst', pt: { mode: 'burst', count: 28, shape: 'star', speedVar: 0.6, sizeVar: 0.4, lifeVar: 0.4, drag: 2.5 }, v: { ptSize: 16, ptSpeed: 300, ptSpread: 360, ptGravity: 0, ptLife: 0.7, ptSizeEnd: 0, ptColor: [255, 240, 150, 1], ptColorEnd: [255, 170, 60, 0], ptSpin: 180 } },
  hit: { label: 'Hit / impact', pt: { mode: 'burst', count: 18, shape: 'spark', speedVar: 0.5, sizeVar: 0.3, lifeVar: 0.3, drag: 5 }, v: { ptSpeed: 420, ptSpread: 360, ptGravity: 0, ptLife: 0.35, ptSize: 10, ptSizeEnd: 4, ptColor: [255, 255, 255, 1], ptColorEnd: [255, 210, 80, 0] } },
  fountain: { label: 'Fountain', pt: { mode: 'stream', rate: 40, shape: 'circle', speedVar: 0.3, sizeVar: 0.3, lifeVar: 0.2, prewarm: true }, v: { ptSpeed: 260, ptDir: 0, ptSpread: 30, ptGravity: 520, ptLife: 1.1, ptSize: 7, ptSizeEnd: 3, ptColor: [76, 201, 240, 1], ptColorEnd: [255, 255, 255, 0] } },
  fire: { label: 'Fire / embers', pt: { mode: 'stream', rate: 50, shape: 'circle', speedVar: 0.5, sizeVar: 0.5, lifeVar: 0.4, emitter: 'line', prewarm: true }, v: { ptSpeed: 90, ptDir: 0, ptSpread: 25, ptGravity: -60, ptLife: 0.9, ptSize: 14, ptSizeEnd: 2, ptColor: [255, 220, 90, 1], ptColorEnd: [255, 60, 30, 0], ptEmit: 18 } },
  confetti: { label: 'Confetti', pt: { mode: 'burst', count: 60, shape: 'square', speedVar: 0.5, sizeVar: 0.3, lifeVar: 0.2, drag: 1.5 }, v: { ptSpeed: 320, ptDir: 0, ptSpread: 120, ptGravity: 380, ptLife: 1.6, ptSize: 7, ptSizeEnd: 6, ptColor: [255, 77, 109, 1], ptColorEnd: [76, 201, 240, 1], ptSpin: 540 } },
  snow: { label: 'Snow / dust', pt: { mode: 'stream', rate: 18, shape: 'circle', speedVar: 0.5, sizeVar: 0.6, lifeVar: 0.2, emitter: 'line', prewarm: true }, v: { ptSpeed: 30, ptDir: 180, ptSpread: 40, ptGravity: 20, ptLife: 2, ptSize: 5, ptSizeEnd: 3, ptColor: [255, 255, 255, 0.9], ptColorEnd: [255, 255, 255, 0], ptEmit: 120 } },
  ring: { label: 'Shockwave rings', pt: { mode: 'burst', count: 3, shape: 'ring', speedVar: 0, sizeVar: 0, lifeVar: 0, burstLen: 0.3 }, v: { ptSpeed: 0, ptSpread: 0, ptLife: 0.6, ptSize: 10, ptSizeEnd: 160, ptColor: [255, 255, 255, 1], ptColorEnd: [255, 255, 255, 0] } },
};
export function applyPtPreset(L, k) { const p = PT_PRESETS[k]; L.pt = Object.assign(ptCfg({}), deep(p.pt), { seed: (L.pt && L.pt.seed) || 1 }); ensureProps(L); for (const n of PT_PROPS) { L.props[n] = { v: deep(p.v[n] != null ? p.v[n] : PD[n].def) }; } }

/** Load-time wiring that touches other modules; called once from main.ts. */
export function setupParticlesSection() {
  Props.secParticles = function (L) {
    const c = ptCfg(L), kids: any[] = [], set = (k, v, re?: any) => { L.pt = Object.assign(ptCfg(L), { [k]: v }); commit('Particles'); if (re) Props.build(); View.request(); };
    const num = (k, o: any = {}) => numInput(Object.assign({ value: c[k], width: 56, dec: 2, live: v => { L.pt = Object.assign(ptCfg(L), { [k]: v }); View.request(); }, onChange: v => set(k, v) }, o));
    kids.push(this.prow('Preset', [dd([['', 'Choose a preset…'], ...Object.entries(PT_PRESETS).map(([k, p]) => [k, p.label])], '', v => { if (!v) return; applyPtPreset(L, v); commit('Particle preset'); Props.build(); View.request(); })]));
    kids.push(this.prow('Emission', [dd([['burst', 'Burst (all at once)'], ['stream', 'Stream (continuous)']], c.mode, v => set('mode', v, true))]));
    if (c.mode === 'burst') kids.push(this.prow('Count', [num('count', { int: true, dec: 0, min: 1, max: 2000 })]), this.prow('Starts at', [num('start', { min: 0 }), h('span', { class: 'unit' }, 's · spread over'), num('burstLen', { min: 0, width: 44 }), h('span', { class: 'unit' }, 's')]));
    else kids.push(this.prow('Per second', [num('rate', { min: 0.1, max: 500 })]), this.prow('', [h('label', { class: 'chkl', title: 'Particles wrap around the end of the timeline, so the exported frames loop perfectly' }, (() => { const cb = h('input', { type: 'checkbox', checked: !!c.prewarm }); cb.onchange = () => set('prewarm', cb.checked, true); return cb; })(), 'Seamless loop')]));
    kids.push(this.prow('Shape', [dd(Object.entries(PT_SHAPES), c.shape, v => { if (v === 'image' && !c.asset) { pickParticleSprite(L); return; } set('shape', v, true); })]));
    if (c.shape === 'image') {
      const a = Assets[c.asset], thumb = h('div', { class: 'ptthumb', title: a ? a.name : 'No image' }); if (a) thumb.style.backgroundImage = `url(${a.data})`;
      kids.push(this.prow('Sprite', [thumb, h('button', { class: 'btn sm', onclick: () => pickParticleSprite(L) }, a ? 'Change…' : 'Choose…'), h('span', { class: 'unit' }, a ? a.name : '')]));
      const tint = h('input', { type: 'checkbox', checked: !!c.tint }); tint.onchange = () => set('tint', tint.checked, true);
      kids.push(this.prow('', [h('label', { class: 'chkl', title: 'Recolor the sprite with Start → End color. Off = original colors (only the color alpha fades it).' }, tint, 'Tint with the colors')]));
    }
    kids.push(this.prow('Emitter', [dd([['point', 'Point'], ['circle', 'Circle (area)'], ['ring', 'Ring (edge)'], ['line', 'Line']], c.emitter, v => set('emitter', v))]));
    for (const n of PT_PROPS) kids.push(this.anyRow(L, n));
    kids.push(h('div', { class: 'unit', style: 'padding:8px 0 2px 40px' }, 'Randomness (0 – 1)'));
    kids.push(this.prow('Speed / size', [num('speedVar', { min: 0, max: 1, width: 46 }), num('sizeVar', { min: 0, max: 1, width: 46 })]), this.prow('Lifetime', [num('lifeVar', { min: 0, max: 1, width: 46 })]), this.prow('Air drag', [num('drag', { min: 0, max: 20, width: 46 })]));
    kids.push(this.prow('Seed', [num('seed', { int: true, dec: 0, width: 46 }), h('button', { class: 'btn sm', onclick: () => set('seed', Math.floor(Math.random() * 999), true) }, 'Randomize')]));
    kids.push(tipBox('Tip:', 'Direction 0° is up. Gravity pulls down (negative floats up). Give the layer an Outer glow for magic sparks, and set Blend to Add.'));
    return this.section('Particles', 'particles', kids);
  };
}
