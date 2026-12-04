import { EASES, EASE_NAMES } from '../../core/easing';
import { THEMES } from '../../core/presets';
import { $$, h } from '../../core/util';
import { checkerColors } from '../../render/backdrop';
import { Sheet } from '../../sheet/sheet';
import { Prefs, savePrefs } from '../../state/prefs';
import { pickColor } from '../components/color-popup';
import { Dialog, frow } from '../components/dialog';
import { dd } from '../components/dropdown-field';
import { numInput } from '../components/number-input';
import { shortcutsPane } from './shortcuts';
import { applyTheme } from '../theme';
import { UI } from '../ui';
import { native } from '../../io/neutralino';
import { registerFileTypes } from '../../io/nativehelper';
import { toast } from '../components/toast';
import { View } from '../../view/viewport';


export function prefsDialog(tab = 'general') {
  const th = h('div', { class: 'themes' }); THEMES.forEach(([n, c]) => { const s = h('div', { class: Prefs.theme === n ? 'on' : '', style: `background:${c}`, title: n }); s.onclick = () => { applyTheme(n); $$('div', th).forEach(x => x.classList.toggle('on', x === s)); }; th.append(s); });
  const ease = dd(Object.keys(EASES).map(k => [k, EASE_NAMES[k]]), Prefs.defaultEase, v => { Prefs.defaultEase = v; savePrefs(); });
  const ck = h('div', { class: 'cswatch', title: 'Checkerboard color' }, h('i', { style: `background:${checkerColors()[0]}` }));
  ck.onclick = () => pickColor(Prefs.checker, c => { Prefs.checker = c; ck.firstChild.style.background = checkerColors()[0]; View.request(); Sheet.draw(); UI.statusChips(); }, () => savePrefs());
  const gs = numInput({ value: Prefs.gridSize, min: 1, max: 512, int: true, width: 54, dec: 0, live: v => { Prefs.gridSize = v; View.request(); }, onChange: v => { Prefs.gridSize = v; savePrefs(); View.request(); } });
  const link = dd([['both', 'Rotation + distance'], ['rotation', 'Rotation only'], ['distance', 'Distance only'], ['none', 'Off']], Prefs.linkHandles || 'both', v => { Prefs.linkHandles = v; savePrefs(); });
  const pen = numInput({ value: Prefs.pencilSmooth ?? 3, min: 0.5, max: 20, step: 0.5, width: 54, onChange: v => { Prefs.pencilSmooth = v; savePrefs(); } });
  const tipsCb = h('input', { type: 'checkbox', checked: Prefs.richTips !== false }); tipsCb.onchange = () => { Prefs.richTips = tipsCb.checked; savePrefs(); };
  const wgCb = h('input', { type: 'checkbox', checked: Prefs.warpGradients !== false }); wgCb.onchange = () => { Prefs.warpGradients = wgCb.checked; savePrefs(); View.request(); };
  const general = h('div', null, frow('Color theme', th), frow('New keyframes', ease), frow('Checkerboard', ck, h('span', { class: 'unit' }, 'preview only')),
    frow('Linked handles', link, h('span', { class: 'unit' }, 'when several nodes are selected')), frow('Pencil smoothing', pen, h('span', { class: 'unit' }, 'px')), frow('Hover tips', h('label', { class: 'chkl' }, tipsCb, 'Show rich tip cards on tools and buttons')), frow('Warp', h('label', { class: 'chkl' }, wgCb, 'Gradients bend with perspective warp / envelope')), 
    h('div', { class: 'unit', style: 'margin-top:6px' }, 'Shift+F1 / Shift+F2 also cycle the theme.'));
  // The exe only: double-clicking a project in Explorer opens it here.
  if (native()) general.append(frow('Project files', h('button', { class: 'btn sm', onclick: async () => toast(await registerFileTypes() ? '.mfproj files now open with MotionForge' : 'Could not set up the file type', 2600) }, 'Open .mfproj files with MotionForge')));
  const keys = shortcutsPane();
  const tabs = h('div', { class: 'stabs' }), body = h('div');
  const show = t => { $$('.stab', tabs).forEach(x => x.classList.toggle('on', x.dataset.t === t)); body.innerHTML = ''; body.append(t === 'general' ? general : keys); if (t !== 'keys') keys._stop(); };
  for (const [t, n] of [['general', 'General'], ['keys', 'Shortcuts']]) { const b = h('div', { class: 'stab', 'data-t': t }, n); b.onclick = () => show(t); tabs.append(b); }
  show(tab);
  Dialog.open({ title: 'Preferences', width: 600, body: h('div', null, tabs, body), buttons: [{ label: 'Done', primary: true }], onClose: () => keys._stop() });
}
export function keysDialog() { prefsDialog('keys'); }
