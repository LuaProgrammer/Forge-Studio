import { commit } from '../../core/history';
import { evalProp } from '@forge/motion/core/model/motion';
import { Assets, setStatic } from '@forge/motion/core/model/project';
import { deep } from '@forge/motion/core/util';
import { KINDS, openFiles } from '../../io/files';
import { addAsset, readFileAs } from '../../io/persistence';
import { ptCfg } from '@forge/motion/render/particles';
import { S } from '../../state/app-state';
import { lastPointer } from '../components/color-popup';
import { Menu } from '../components/menu';
import { Props } from './panel';
import { ensureProps } from './section-effects';
import { View } from '../../view/viewport';


/* choose an image for particles: one already in the project, or import a new one */
export function pickParticleSprite(L) {
  const apply = id => { L.pt = Object.assign(ptCfg(L), { shape: 'image', asset: id }); if (evalProp(L, 'ptSize', S.t) < 16) setStatic(L, 'ptSize', 24); commit('Particle sprite'); Props.build(); View.request(); };
  const imp = async () => { const [f] = await openFiles('Choose an image', KINDS.images); if (!f) return; apply(await addAsset(await readFileAs(f), f.name)); };
  const ids = Object.keys(Assets).filter(id => Assets[id].img);
  if (!ids.length) return imp();
  const r = lastPointer || { x: 300, y: 300 };
  Menu.build([{ header: 'Particle sprite' }, ...ids.map(id => ({ label: Assets[id].name, run: () => apply(id) })), '-', { label: 'Import an image…', run: imp }], r.x, r.y);
}
export const FX_PRESETS = {
  neon: { label: 'Neon', fx: ['glow', 'iglow'], v: L => ({ glowColor: fillColorOf(L, [255, 255, 255, 1]), glowSize: 14, glowStrength: 220, iglowColor: [255, 255, 255, 0.9], iglowSize: 4, iglowStrength: 70 }) },
  soft: { label: 'Soft shadow', fx: ['shadow'], v: () => ({ shColor: [0, 0, 0, 0.45], shOffset: [0, 6], shBlur: 14 }) },
  hard: { label: 'Hard shadow (retro)', fx: ['shadow'], v: () => ({ shColor: [0, 0, 0, 1], shOffset: [5, 5], shBlur: 0 }) },
  glassy: { label: 'Glassy', fx: ['iglow', 'shadow'], v: () => ({ iglowColor: [255, 255, 255, 0.85], iglowSize: 10, iglowStrength: 90, shColor: [0, 0, 0, 0.25], shOffset: [0, 3], shBlur: 6 }) },
  outline: { label: 'Glowing outline', fx: ['glow'], v: () => ({ glowColor: [255, 255, 255, 1], glowSize: 3, glowStrength: 300 }) },
  energy: { label: 'Energy (hot core)', fx: ['glow', 'iglow'], v: L => ({ glowColor: fillColorOf(L, [255, 170, 40, 1]), glowSize: 22, glowStrength: 160, iglowColor: [255, 250, 220, 1], iglowSize: 12, iglowStrength: 140 }) },
  dreamy: { label: 'Dreamy (soft blur)', fx: ['blur', 'glow'], v: () => ({ blurAmt: 2, glowColor: [255, 140, 220, 1], glowSize: 20, glowStrength: 120 }) },
  lifted: { label: 'Lifted card', fx: ['shadow', 'iglow'], v: () => ({ shColor: [0, 0, 0, 0.35], shOffset: [0, 10], shBlur: 22, iglowColor: [255, 255, 255, 0.35], iglowSize: 3, iglowStrength: 60 }) },
};
export function fillColorOf(L, fb) { const f = L.props.fill && evalProp(L, 'fill', S.t); if (!f || f.type === 'none') return fb; if (f.type === 'solid') return [f.color[0], f.color[1], f.color[2], 1]; if (f.stops && f.stops.length) { const c = f.stops[f.stops.length >> 1][1]; return [c[0], c[1], c[2], 1]; } return fb; }
export function applyFxPreset(L, k) {
  L.fx = {}; L.fxOff = {}; if (k === '__clear') return;
  const p = FX_PRESETS[k]; for (const f of p.fx) L.fx[f] = true; ensureProps(L);
  const v = p.v(L); for (const n in v) L.props[n] = { v: deep(v[n]) };
}
/* choose an image (or SVG) already in the project, or import one; cb(assetId) */
export function pickAssetFor(cb, title = 'Choose an image') {
  const imp = async () => { const [f] = await openFiles(title, KINDS.pictures); if (!f) return; cb(await addAsset(await readFileAs(f), f.name)); };
  const ids = Object.keys(Assets).filter(id => Assets[id].img);
  if (!ids.length) return imp();
  const r = lastPointer || { x: 300, y: 300 };
  Menu.build([{ header: title }, ...ids.map(id => ({ label: Assets[id].name, run: () => cb(id) })), '-', { label: 'Import an image or SVG…', run: imp }], r.x, r.y);
}
