import { icon } from './icons';
import { css } from '../core/color';
import { Docs } from '../core/documents';
import { commit } from '../core/history';
import { P } from '../core/model/project';
import { RES_PRESETS } from '../core/presets';
import { $, h } from '../core/util';
import { C } from '../demos/demos';
import { S, frames, snapT } from '../state/app-state';
import { Prefs, savePrefs } from '../state/prefs';
import { pickColor } from './components/color-popup';
import { Menu } from './components/menu';
import { numInput } from './components/number-input';
import { sizePair } from './components/size-pair';
import { toast } from './components/toast';
import { UI } from './ui';


export function presetMenu(btn, apply) {
  const r = btn.getBoundingClientRect(); Menu.close();
  Menu.build(RES_PRESETS.map(p => p === '-' ? '-' : { label: `${p[0]} × ${p[1]}${p[2] ? '  · ' + p[2] : ''}`, checked: () => P.w === p[0] && P.h === p[1], run: () => apply(p[0], p[1]) }), r.left, r.bottom + 2);
}
export function setCompSize(w, hh) { if (Docs.home) return; P.w = w; P.h = hh; commit('Canvas size'); S.fitPending = true; UI.refreshAll(); }
export function buildOptions() {
  const o = $('#options'); o.innerHTML = '';
  const name = h('input', { class: 'inp', value: P.name, spellcheck: 'true', style: 'width:130px', title: 'Animation name (used for export file names)' });
  name.onchange = () => { P.name = name.value.trim() || 'Untitled'; commit('Rename'); UI.title(); Docs.tabs(); };
  const [w, lk, hh] = sizePair({ w: P.w, h: P.h, min: 1, max: 4096, getLock: () => Prefs.lockComp, setLock: v => { Prefs.lockComp = v; savePrefs(); }, onChange: (a, b) => setCompSize(a, b) });
  const pre = h('div', { class: 'ibtn', title: 'Size presets', style: 'width:20px', html: icon('chevronDown', 10) });
  pre.onclick = () => presetMenu(pre, setCompSize);
  const fps = numInput({ value: P.fps, min: 1, max: 120, int: true, width: 42, dec: 0, onChange: v => { if (v === P.fps) return; P.fps = v; S.t = snapT(S.t); commit('Frame rate'); UI.refreshAll(); } });
  fps.title = 'Frames per second — type, drag or scroll';
  const dur = numInput({ value: P.duration, min: 0.05, max: 600, step: 0.1, width: 52, onChange: v => { P.duration = v; S.t = Math.min(S.t, v); commit('Duration'); UI.refreshAll(); } });
  const frl = h('span', { class: 'unit' }, `${frames()} frames`);
  const bgCol = P.bg || P._lastBg || C('#1e1e1e');
  const bgSw = h('div', { class: 'cswatch', title: P.bg ? 'Background color (exported)' : 'Background color — used when the checkerboard (transparency) is off' }, h('i', { style: `background:${css(bgCol)}` }));
  bgSw.onclick = () => pickColor(bgCol, c => { P._lastBg = c; if (P.bg) P.bg = c; UI.requestView(); bgSw.firstChild.style.background = css(c); }, () => commit('Background'));
  const rec = h('div', { id: 'rec', class: S.rec ? 'on' : '', title: 'Auto-key (K): when on, every change creates a keyframe at the playhead' }, h('div', { class: 'dot' }), 'Auto-key');
  rec.onclick = () => toggleRec();
  o.append(
    h('div', { class: 'ob' }, h('label', null, 'Name'), name), h('div', { class: 'ob-sep' }),
    h('div', { class: 'ob' }, h('label', null, 'Size'), w, lk, hh, pre), h('div', { class: 'ob-sep' }),
    h('div', { class: 'ob' }, fps, h('span', { class: 'unit' }, 'fps')), h('div', { class: 'ob-sep' }),
    h('div', { class: 'ob' }, h('label', null, 'Length'), dur, h('span', { class: 'unit' }, 's'), frl), h('div', { class: 'ob-sep' }),
    h('div', { class: 'ob' }, h('label', null, 'Background'), bgSw),
    h('div', { style: 'flex:1' }),
    rec
  );
}
export function toggleRec() { S.rec = !S.rec; const r = $('#rec'); r && r.classList.toggle('on', S.rec); toast(S.rec ? 'Auto-key on: changes create keyframes' : 'Auto-key off'); }
