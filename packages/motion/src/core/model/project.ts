import { getProp } from './interp';
import { PD, layerPropNames } from './schema';
import { deep, uid } from '../util';


/* ================= project ================= */
export const Assets: any = {};  // id -> {name, data (dataURL), img, w, h}
export function newProject(o: any = {}) {
  return Object.assign({ name: 'Untitled', w: 256, h: 256, fps: 30, duration: 2, bg: null, layers: [], sheet: null }, o);
}
export let P = newProject();
export function setProject(p) { P = p; }
export function getP() { return P; }
export function newLayer(type, o: any = {}) {
  const L = Object.assign({ id: uid('L'), name: 'Layer', type, kind: null, parent: null, visible: true, locked: false, blend: 'normal', matte: null, matteMode: 'alpha', props: {}, join: 'round', cap: 'round', strokeOver: true, open: false }, o);
  for (const n of layerPropNames(L)) if (!L.props[n]) L.props[n] = { v: deep(PD[n].def) };
  return L;
}
export function setStatic(L, name, v) { const p = getProp(L, name); p.v = v; }
