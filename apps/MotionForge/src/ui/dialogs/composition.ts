import { MAX_SIDE } from '../../core/limits';
import { commit } from '../../core/history';
import { P } from '@forge/motion/core/model/project';
import { clamp, h } from '@forge/motion/core/util';
import { C } from '../../demos/demos';
import { S, snapT } from '../../state/app-state';
import { Dialog, frow } from '../components/dialog';
import { numInput } from '../components/number-input';
import { sizePair } from '../components/size-pair';
import { presetMenu } from '../comp-actions';
import { UI } from '../ui';
import { checksSettings, compGridSettings } from '../canvas-settings';


/* Composition settings (File › New is ui/home/new-view.ts) */
export function compForm(o) {
  const st = { w: o.w, h: o.h, lock: false };
  const name = h('input', { class: 'inp', value: o.name, style: 'width:200px', spellcheck: 'true' });
  const [w, lk, hh] = sizePair({ w: o.w, h: o.h, min: 1, max: MAX_SIDE, width: 64, getLock: () => st.lock, setLock: v => st.lock = v, onChange: (a, b) => { st.w = a; st.h = b; } });
  const pre = h('button', { class: 'btn sm', onclick: () => presetMenu(pre, (a, b) => { st.w = a; st.h = b; w.value = a; hh.value = b; }) }, 'Presets ▾');
  const fps = numInput({ value: o.fps, min: 1, max: 120, int: true, width: 54, dec: 0, unit: ' fps', live: () => upd(), onChange: () => upd() });
  const dur = numInput({ value: o.duration, min: 0.05, max: 600, step: 0.1, width: 64, unit: ' s', live: () => upd(), onChange: () => upd() });
  const fl = h('span', { class: 'unit' }); function upd() { fl.textContent = `= ${Math.round((parseFloat(dur.value) || 0) * (parseFloat(fps.value) || 0))} frames`; } upd();
  const tr = h('input', { type: 'checkbox', checked: !o.bg });
  const body = h('div', null, frow('Name', name), frow('Size', w, lk, hh, h('span', { class: 'unit' }, 'px'), pre), frow('Frame rate', fps), frow('Length', dur, fl), frow('', h('label', { class: 'chkl' }, tr, 'Transparent background')));
  return { body, get: () => ({ name: name.value.trim() || 'Untitled', w: parseInt(w.value) || st.w, h: parseInt(hh.value) || st.h, fps: clamp(parseInt(fps.value) || o.fps, 1, 120), duration: parseFloat(dur.value) || o.duration, transparent: tr.checked }) };
}
export function compSettingsDialog() {
  const f = compForm(P);
  // The grid and the checks change the composition right away; they fold open under the rest.
  const more = h('details', { class: 'comp-more' }, h('summary', null, 'Grid and checkerboard'));
  more.addEventListener('toggle', () => { if (more.open && more.children.length < 2) more.append(compGridSettings(), h('h4', null, 'Checkerboard'), checksSettings(true)); });
  f.body.append(more);
  Dialog.open({ title: 'Composition settings', width: 480, body: f.body, buttons: [{ label: 'Cancel' }, { label: 'OK', primary: true, action: () => { const v = f.get(); const resized = v.w !== P.w || v.h !== P.h; Object.assign(P, { name: v.name, w: v.w, h: v.h, fps: v.fps, duration: v.duration }); if (v.transparent && P.bg) { P._lastBg = P.bg; P.bg = null; } else if (!v.transparent && !P.bg) P.bg = P._lastBg || C('#1e1e1e'); S.t = clamp(snapT(S.t), 0, P.duration); commit('Composition settings'); if (resized) S.fitPending = true; UI.refreshAll(); } }] });
}
