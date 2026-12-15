import { DEFAULT_KEYS, KeyMap } from '../../app/keymap';
import { buildMenus } from '../../app/menus';
import { MODK, h } from '../../core/util';
import { Prefs, savePrefs } from '../../state/prefs';
import { toast } from '../components/toast';
import { icon } from '../icons';
import { UI } from '../ui';


export function shortcutsPane() {
  const wrap = h('div', { class: 'kedit' });
  const search = h('input', { class: 'inp', placeholder: 'Search actions or shortcuts (e.g. “undo” or “ctrl+d”)', style: 'flex:1' });
  const byKey = h('button', { class: 'btn sm', title: 'Press a key combination to find what it does' }, '⌨ Find by key');
  const list = h('div', { class: 'klist' });
  let capture: any = null;
  const render = () => {
    const q = search.value.trim().toLowerCase(), acts = KeyMap.actions(), groups: any = {};
    for (const id in acts) { const a = acts[id], keys = KeyMap.label(id).toLowerCase(), ks = KeyMap.get(id).join(' ').toLowerCase(); if (q && !a.label.toLowerCase().includes(q) && !keys.includes(q) && !ks.includes(q) && !id.includes(q)) continue; (groups[a.group] = groups[a.group] || []).push(id); }
    list.innerHTML = '';
    const order = ['Tools', 'Playback', 'File', 'Edit', 'Composition', 'Layer', 'Animation', 'View', 'Window', 'Help', 'Other'];
    for (const g of order) {
      if (!groups[g]) continue; list.append(h('div', { class: 'kgroup' }, g));
      for (const id of groups[g]) {
        const combos = KeyMap.get(id), over = Prefs.keys && Prefs.keys[id] !== undefined;
        const chips = h('div', { class: 'kchips' });
        combos.forEach((c, ci) => { const ch = h('div', { class: 'kchip', title: 'Click to change' }, c.replace(/Ctrl/g, MODK)); ch.onclick = () => startCap(id, ci, ch); const x = h('span', { class: 'kx', title: 'Remove', html: icon('x', 9) }); x.onclick = ev => { ev.stopPropagation(); const n = KeyMap.get(id).slice(); n.splice(ci, 1); KeyMap.set(id, n); render(); }; ch.append(x); chips.append(ch); });
        const add = h('div', { class: 'kchip add', title: 'Add a shortcut' }, '+'); add.onclick = () => startCap(id, combos.length, add); chips.append(add);
        const reset = h('div', { class: 'ibtn sm' + (over ? '' : ' dis'), title: 'Reset to default', html: '↺' }); reset.onclick = () => { KeyMap.set(id, (DEFAULT_KEYS[id] || []).slice()); render(); };
        list.append(h('div', { class: 'krow' + (over ? ' over' : '') }, h('span', { class: 'klabel' }, KeyMap.actions()[id].label), chips, reset));
      }
    }
    if (!list.children.length) list.append(h('div', { class: 'empty' }, 'No matches'));
  };
  const stopCap = () => { if (capture) { removeEventListener('keydown', capture.fn, true); capture.el.classList.remove('capturing'); capture = null; } };
  const startCap = (id, ci, el) => {
    stopCap(); el.classList.add('capturing'); el.textContent = 'Press keys…';
    const fn = e => {
      e.preventDefault(); e.stopImmediatePropagation(); if (e.key === 'Escape') { stopCap(); render(); return; }
      const c = KeyMap.combo(e); if (!c) return;
      const other = KeyMap.find(c); if (other && other !== id && other.startsWith('tool.') && id.startsWith('tool.')) toast(`${c.replace(/Ctrl/g, MODK)} is now shared with “${KeyMap.actions()[other].label}” — pressing it cycles between them`, 3200);
      else if (other && other !== id) { KeyMap.set(other, KeyMap.get(other).filter(x => x !== c)); toast(`${c.replace(/Ctrl/g, MODK)} was removed from “${KeyMap.actions()[other].label}”`, 2600); }
      const n = KeyMap.get(id).slice(); n[ci] = c; KeyMap.set(id, [...new Set(n.filter(Boolean))]); stopCap(); render();
    };
    capture = { fn, el }; addEventListener('keydown', fn, true);
  };
  search.oninput = render;
  byKey.onclick = () => { byKey.textContent = 'Press keys…'; const fn = e => { e.preventDefault(); e.stopImmediatePropagation(); removeEventListener('keydown', fn, true); byKey.textContent = '⌨ Find by key'; if (e.key === 'Escape') return; const c = KeyMap.combo(e); if (c) { search.value = c.toLowerCase(); render(); } }; addEventListener('keydown', fn, true); };
  // Asks in place (a second window would close this one): the first click arms it, the second resets.
  let armed = 0;
  const resetAll = h('button', { class: 'btn sm', title: 'Reset every shortcut to the default', onclick: () => {
    if (!armed) { resetAll.textContent = 'Click again to reset all'; armed = window.setTimeout(() => { armed = 0; resetAll.textContent = 'Reset all'; }, 3000); return; }
    clearTimeout(armed); armed = 0; resetAll.textContent = 'Reset all';
    Prefs.keys = {}; savePrefs(); buildMenus(); UI.toolbar(); render();
  } }, 'Reset all');
  wrap.append(h('div', { style: 'display:flex;gap:6px;margin-bottom:8px' }, search, byKey, resetAll), list,
    h('div', { class: 'unit', style: 'margin-top:8px;line-height:1.45' }, 'Fixed keys: Space (hold) pans · Enter / Esc finish the pen, node editor, shape builder and text · Esc deselects · Backspace removes the last pen node · in the node editor and Gradient tool the arrows move the picked nodes or stops · while dragging: ' + MODK + ' constrains (15° steps, proportions, one axis), Shift works from the center, Alt turns snapping off.'));
  render(); wrap._stop = stopCap; return wrap;
}
