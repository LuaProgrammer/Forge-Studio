import { css, hex2rgba, hsl2rgb, rgb2hsl, rgba2hex } from '../../core/color';
import { Hist, commit } from '../../core/history';
import { P } from '../../core/model/project';
import { clamp, h, store } from '../../core/util';
import { numInput } from './number-input';
import { icon } from '../icons';
import { canPickScreenColor, pickScreenColor } from '../../io/nativehelper';


/* ================= HSL color picker (popover) ================= */
export let lastPointer = { x: innerWidth / 2, y: innerHeight / 2 };
addEventListener('pointerdown', e => { lastPointer = { x: e.clientX, y: e.clientY }; }, true);
export function hex8(c) { const a = clamp(c[3] ?? 1, 0, 1); return rgba2hex(c) + (a < 0.999 ? Math.round(a * 255).toString(16).padStart(2, '0') : ''); }
export function hex8rgba(hx) { const s = hx.replace('#', ''); return hex2rgba(s.slice(0, 6), s.length === 8 ? parseInt(s.slice(6), 16) / 255 : 1); }
export function hx8css(hx) { return css(hex8rgba(hx)); }
export const ColorPop = {
  el: null,
  close(ok) { if (!this.el) return; const st = this.st; this.el.remove(); this.el = null; document.removeEventListener('pointerdown', this.off, true); document.removeEventListener('keydown', this.kh, true); if (ok) { const hx = hex8(st.c); const rec = store.get('recentColors', []); store.set('recentColors', [hx, ...rec.filter(x => x !== hx)].slice(0, 16)); st.onDone && st.onDone(st.c.slice()); } else { st.onInput(st.init.slice()); st.onDone && st.onDone(st.init.slice()); } },
  open(init, onInput, onDone, at = lastPointer) {
    this.close(true);
    const st = this.st = { init: init.slice(), c: init.slice(), onInput, onDone };
    let [H, Sa, Li] = rgb2hsl(st.c[0], st.c[1], st.c[2]);
    const track = (cls) => { const t = h('div', { class: 'ctrack ' + cls }, h('div', { class: 'cgrad' }), h('div', { class: 'cthumb' })); return t; };
    const tH = track('h'), tS = track('s'), tL = track('l'), tA = track('a');
    const nH = numInput({ value: Math.round(H), min: 0, max: 360, int: true, width: 46, dec: 0, live: v => { H = v; apply(); }, onChange: v => { H = v; apply(); } });
    const nS = numInput({ value: Math.round(Sa), min: 0, max: 100, int: true, width: 46, dec: 0, live: v => { Sa = v; apply(); }, onChange: v => { Sa = v; apply(); } });
    const nL = numInput({ value: Math.round(Li), min: 0, max: 100, int: true, width: 46, dec: 0, live: v => { Li = v; apply(); }, onChange: v => { Li = v; apply(); } });
    const nA = numInput({ value: Math.round(st.c[3] * 100), min: 0, max: 100, int: true, width: 46, dec: 0, live: v => { st.c[3] = v / 100; apply(true); }, onChange: v => { st.c[3] = v / 100; apply(true); } });
    const hex = h('input', { class: 'inp', style: 'width:96px;font-family:ui-monospace,Consolas,monospace', spellcheck: false });
    const prevNew = h('div'), prevOld = h('div', { title: 'Original — click to restore' });
    prevOld.onclick = () => { st.c = st.init.slice(); [H, Sa, Li] = rgb2hsl(st.c[0], st.c[1], st.c[2]); apply(true); };
    const eye = canPickScreenColor() ? h('button', { class: 'ibtn', title: 'Pick a color from the screen', html: icon('drop', 16) }) : null;
    if (eye) eye.onclick = async () => { const hit = await pickScreenColor(); if (!hit) return; const c = hex2rgba(hit); st.c = [c[0], c[1], c[2], st.c[3]]; [H, Sa, Li] = rgb2hsl(c[0], c[1], c[2]); apply(true); };
    const rec = h('div', { class: 'cswatches' });
    const useHex = hx => { const c = hex8rgba(hx); st.c = c; [H, Sa, Li] = rgb2hsl(c[0], c[1], c[2]); apply(true); };
    const swEl = (hx, onRemove, tipText) => { const sw = h('div', { class: 'crs', title: `${hx}${tipText}`, style: `background:linear-gradient(${hx8css(hx)},${hx8css(hx)}),repeating-conic-gradient(#999 0 25%,#ddd 0 50%) 0 0/6px 6px` }); sw.onclick = () => useHex(hx); sw.oncontextmenu = e => { e.preventDefault(); onRemove(); }; return sw; };
    const buildSw = () => {
      rec.innerHTML = '';
      const recents = store.get('recentColors', ['#ffffff', '#000000', '#7b61ff', '#4cc9f0', '#ffe066', '#ff7a1a', '#ff4d6d', '#3ddc97']);
      rec.append(h('div', { class: 'swlab' }, 'Recent', h('span', { style: 'flex:1' }), recents.length ? h('a', { class: 'unit', style: 'cursor:pointer', onclick: () => { store.set('recentColors', []); buildSw(); } }, 'clear') : null));
      rec.append(h('div', { class: 'swrow' }, recents.map(hx => swEl(hx, () => { store.set('recentColors', recents.filter(x => x !== hx)); buildSw(); }, ' · right-click to remove'))));
      const docSw = (typeof P !== 'undefined' && P.swatches) || [];
      const add = h('div', { class: 'swadd', title: 'Add the current color to this project’s swatches' }, '+'); add.onclick = () => { P.swatches = [...(P.swatches || []).filter(x => x !== hex8(st.c)), hex8(st.c)]; if (typeof Hist !== 'undefined') commit('Add swatch'); buildSw(); };
      rec.append(h('div', { class: 'swlab' }, 'Project swatches', h('span', { class: 'unit', style: 'font-size:10px' }, 'saved with the file')));
      rec.append(h('div', { class: 'swrow' }, docSw.map(hx => swEl(hx, () => { P.swatches = P.swatches.filter(x => x !== hx); commit('Remove swatch'); buildSw(); }, ' · right-click to remove')), add));
    };
    buildSw();
    const row = (lb, t, n) => h('div', { class: 'crow2' }, h('span', { class: 'clab' }, lb), t, n);
    const el = this.el = h('div', { class: 'cpop' },
      h('div', { class: 'cprev' }, h('div', { class: 'cpv' }, prevOld, prevNew), h('div', { style: 'flex:1' }), eye),
      row('H', tH, nH), row('S', tS, nS), row('L', tL, nL), row('A', tA, nA),
      h('div', { class: 'crow2' }, h('span', { class: 'clab' }, '#'), hex, h('div', { style: 'flex:1' }), h('button', { class: 'btn sm primary', onclick: () => this.close(true) }, 'OK')),
      rec);
    document.body.append(el);
    const drag = (t, set) => t.addEventListener('pointerdown', e => { t.setPointerCapture(e.pointerId); const mv = ev => { const r = t.getBoundingClientRect(); set(clamp((ev.clientX - r.left) / r.width, 0, 1)); apply(); }; mv(e); const up = () => { t.removeEventListener('pointermove', mv); t.removeEventListener('pointerup', up); }; t.addEventListener('pointermove', mv); t.addEventListener('pointerup', up); });
    drag(tH, u => H = Math.round(u * 360)); drag(tS, u => Sa = Math.round(u * 100)); drag(tL, u => Li = Math.round(u * 100)); drag(tA, u => st.c[3] = Math.round(u * 100) / 100);
    hex.onchange = () => { const v = hex.value.trim().replace('#', ''); if (/^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) { const c = hex2rgba(v.length === 3 ? v : v.slice(0, 6), v.length === 8 ? parseInt(v.slice(6), 16) / 255 : st.c[3]); st.c = c; [H, Sa, Li] = rgb2hsl(c[0], c[1], c[2]); apply(true); } else apply(true); };
    hex.onkeydown = e => { if (e.key === 'Enter') hex.blur(); e.stopPropagation(); };
    const setT = (t, u, grad) => { t.firstChild.style.background = grad; t.lastChild.style.left = (u * 100) + '%'; };
    function apply(fromRGB?: any) {
      if (!fromRGB) { const rgb = hsl2rgb(H, Sa, Li); st.c = [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2]), st.c[3]]; }
      const hsl = (hh, s, l) => `hsl(${hh},${s}%,${l}%)`;
      setT(tH, H / 360, 'linear-gradient(90deg,' + [0, 60, 120, 180, 240, 300, 360].map(x => hsl(x, 100, 50)).join(',') + ')');
      setT(tS, Sa / 100, `linear-gradient(90deg,${hsl(H, 0, Li)},${hsl(H, 100, Li)})`);
      setT(tL, Li / 100, `linear-gradient(90deg,#000,${hsl(H, Sa, 50)},#fff)`);
      setT(tA, st.c[3], `linear-gradient(90deg,rgba(${st.c[0]},${st.c[1]},${st.c[2]},0),rgb(${st.c[0]},${st.c[1]},${st.c[2]})),repeating-conic-gradient(#999 0 25%,#ddd 0 50%) 0 0/8px 8px`);
      const set = (n, v) => { if (document.activeElement !== n) n.value = Math.round(v); };
      set(nH, H); set(nS, Sa); set(nL, Li); set(nA, st.c[3] * 100);
      if (document.activeElement !== hex) hex.value = rgba2hex(st.c) + (st.c[3] < 1 ? Math.round(st.c[3] * 255).toString(16).padStart(2, '0') : '');
      prevNew.style.background = css(st.c); prevOld.style.background = css(st.init);
      st.onInput(st.c.slice());
    }
    apply(true);
    const r = el.getBoundingClientRect(); el.style.left = clamp(at.x - r.width - 12, 6, innerWidth - r.width - 6) + 'px'; el.style.top = clamp(at.y - 40, 6, innerHeight - r.height - 6) + 'px';
    this.off = e => { if (!el.contains(e.target)) this.close(true); };
    this.kh = e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); this.close(false); } else if (e.key === 'Enter' && document.activeElement && !el.contains(document.activeElement)) { e.preventDefault(); this.close(true); } };
    setTimeout(() => { document.addEventListener('pointerdown', this.off, true); document.addEventListener('keydown', this.kh, true); }, 0);
  },
};
export function pickColor(init, onInput, onDone) { ColorPop.open(init, onInput, onDone); }
