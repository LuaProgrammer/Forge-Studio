import { css, hex2rgba, rgba2hex } from '@forge/motion/core/color';
import { ColorPicker } from '@forge/controls/colorpicker';
import { setColorMemory } from '@forge/controls/colorformat';
import { Prefs, setPrefs } from '../../state/prefs';
import { Hist, commit } from '../../core/history';
import { P } from '@forge/motion/core/model/project';
import { clamp, h, store } from '@forge/motion/core/util';
import { icon } from '../icons';
import { canPickScreenColor, pickScreenColor } from '../../io/screen-pick';


// The picker's shape and format are in Preferences › Editing too. (Recent colors are this pop-up's own row, with opacity.)
setColorMemory(() => ({ colorFormat: Prefs.colorFormat, colorPicker: Prefs.colorPicker }), (p) => { const q = { ...p }; delete q.recentColors; if (Object.keys(q).length) setPrefs(q); });
const six = (c) => rgba2hex(c).slice(0, 7);

/* ================= color picker (popover) ================= */
export let lastPointer = { x: innerWidth / 2, y: innerHeight / 2 };
addEventListener('pointerdown', e => { lastPointer = { x: e.clientX, y: e.clientY }; }, true);
export function hex8(c) { const a = clamp(c[3] ?? 1, 0, 1); return rgba2hex(c) + (a < 0.999 ? Math.round(a * 255).toString(16).padStart(2, '0') : ''); }
export function hex8rgba(hx) { const s = hx.replace('#', ''); return hex2rgba(s.slice(0, 6), s.length === 8 ? parseInt(s.slice(6), 16) / 255 : 1); }
export function hx8css(hx) { return css(hex8rgba(hx)); }
export const ColorPop = {
  el: null, picker: null as ColorPicker | null,
  close(ok) { if (!this.el) return; const st = this.st; this.picker?.destroy(); this.picker = null; this.el.remove(); this.el = null; document.removeEventListener('pointerdown', this.off, true); document.removeEventListener('keydown', this.kh, true); if (ok) { const hx = hex8(st.c); const rec = store.get('recentColors', []); store.set('recentColors', [hx, ...rec.filter(x => x !== hx)].slice(0, 16)); st.onDone && st.onDone(st.c.slice()); } else { st.onInput(st.init.slice()); st.onDone && st.onDone(st.init.slice()); } },
  open(init, onInput, onDone, at = lastPointer) {
    this.close(true);
    const st = this.st = { init: init.slice(), c: init.slice(), onInput, onDone };
    // The suite's color picker; its menu picks the shape and the format.
    const picker = this.picker = new ColorPicker({
      get: () => ({ color: six(st.c), alpha: st.c[3] ?? 1 }), set: (c) => { st.c = hex2rgba(c.color.slice(1), c.alpha); show(); },
      eyedropper: canPickScreenColor() ? () => pickScreenColor() : undefined,
    });
    const hex = h('input', { class: 'inp', style: 'width:80px;font-family:ui-monospace,Consolas,monospace', spellcheck: false, title: 'Hex color (3, 6 or 8 digits; 8 includes opacity)' });
    const prevNew = h('div', { title: 'New color' }), prevOld = h('div', { title: 'Original — click to restore' });
    const take = (c) => { st.c = c; picker.take(six(c)); show(); };
    prevOld.onclick = () => take(st.init.slice());
    const rec = h('div', { class: 'cswatches' });
    const useHex = hx => take(hex8rgba(hx));
    const swEl = (hx, onRemove, tipText) => { const sw = h('div', { class: 'crs', title: `${hx}${tipText}`, style: `background:linear-gradient(${hx8css(hx)},${hx8css(hx)}),repeating-conic-gradient(#999 0 25%,#ddd 0 50%) 0 0/6px 6px` }); sw.onclick = () => useHex(hx); sw.oncontextmenu = e => { e.preventDefault(); onRemove(); }; return sw; };
    const buildSw = () => {
      rec.innerHTML = '';
      const recents = store.get('recentColors', ['#ffffff', '#000000', '#808080', '#4cc9f0', '#ffe066', '#ff7a1a', '#ff4d6d', '#3ddc97']);
      rec.append(h('div', { class: 'swlab' }, 'Recent', h('span', { style: 'flex:1' }), recents.length ? h('a', { class: 'unit', style: 'cursor:pointer', onclick: () => { store.set('recentColors', []); buildSw(); } }, 'clear') : null));
      rec.append(h('div', { class: 'swrow' }, recents.map(hx => swEl(hx, () => { store.set('recentColors', recents.filter(x => x !== hx)); buildSw(); }, ' · right-click to remove'))));
      const docSw = (typeof P !== 'undefined' && P.swatches) || [];
      const add = h('div', { class: 'swadd', title: 'Add the current color to this project’s swatches' }, '+'); add.onclick = () => { P.swatches = [...(P.swatches || []).filter(x => x !== hex8(st.c)), hex8(st.c)]; if (typeof Hist !== 'undefined') commit('Add swatch'); buildSw(); };
      rec.append(h('div', { class: 'swlab' }, 'Project swatches', h('span', { class: 'unit', style: 'font-size:10px' }, 'saved with the file')));
      rec.append(h('div', { class: 'swrow' }, docSw.map(hx => swEl(hx, () => { P.swatches = P.swatches.filter(x => x !== hx); commit('Remove swatch'); buildSw(); }, ' · right-click to remove')), add));
    };
    buildSw();
    const hexRow = h('div', { class: 'crow2' }, h('div', { class: 'cpv' }, prevOld, prevNew), h('span', { class: 'clab' }, '#'), hex, h('div', { style: 'flex:1' }), h('button', { class: 'btn sm primary', onclick: () => this.close(true) }, 'OK'));
    const el = this.el = h('div', { class: 'cpop' },
      picker.el, hexRow, rec);
    document.body.append(el);
    hex.onchange = () => { const v = hex.value.trim().replace('#', ''); if (/^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) take(hex2rgba(v.length === 3 ? v : v.slice(0, 6), v.length === 8 ? parseInt(v.slice(6), 16) / 255 : st.c[3])); else show(); };
    hex.onkeydown = e => { if (e.key === 'Enter') hex.blur(); e.stopPropagation(); };
    function show() {
      if (document.activeElement !== hex) hex.value = hex8(st.c);
      prevNew.style.background = css(st.c); prevOld.style.background = css(st.init);
      st.onInput(st.c.slice());
    }
    show();
    const r = el.getBoundingClientRect(); el.style.left = clamp(at.x - r.width - 12, 6, innerWidth - r.width - 6) + 'px'; el.style.top = clamp(at.y - 40, 6, innerHeight - r.height - 6) + 'px';
    this.off = e => { if (!el.contains(e.target)) this.close(true); };
    this.kh = e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); this.close(false); } else if (e.key === 'Enter' && document.activeElement && !el.contains(document.activeElement)) { e.preventDefault(); this.close(true); } };
    setTimeout(() => { document.addEventListener('pointerdown', this.off, true); document.addEventListener('keydown', this.kh, true); }, 0);
  },
};
export function pickColor(init, onInput, onDone) { ColorPop.open(init, onInput, onDone); }
