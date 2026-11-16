// The 2D view's background choices: one list and two reusable pieces, the swatch row (`bgSwatches`: UV Editing's status
// panel, Material Lab / Graph's 2D view) and the 2D bar's button with its menu (`bg2DButton`).
import { h, bus } from '../util';
import { S, type Bg2D } from '../core/state';
import { showMenu } from './widgets';
import { apply2DBackground } from '../viewport/viewport';

const CHK = (a: string, b: string) => `conic-gradient(${a} 25%, ${b} 0 50%, ${a} 0 75%, ${b} 0) 0 0 / 8px 8px`;
export const BG2D_LIST: { id: Bg2D; label: string; css: string }[] = [
  { id: 'default', label: 'Default (dark, the empty space dimmed)', css: '#1d1d1d' },
  { id: 'dark', label: 'Dark checkers', css: CHK('#1c1c1c', '#2b2b2b') },
  { id: 'light', label: 'Light checkers', css: CHK('#ffffff', '#cccccc') },
  { id: 'gray', label: 'Dark gray', css: '#333' },
  { id: 'white', label: 'White', css: '#fff' },
  { id: 'env', label: 'Environment', css: 'linear-gradient(180deg, #9cc3ee, #e9ddc8 55%, #6f6a5f 56%, #4d4a44)' },
];
const swatch = (css: string, size = 14) => `<i class="bg2d-sw" style="width:${size}px;height:${size}px;background:${css}"></i>`;
export function setBg2D(b: Bg2D) { S.disp.bg2d = b; apply2DBackground(); bus.emit('display'); bus.emit('bg2d'); }
/** The small button in the 2D view's bar: shows the current background, opens the choices. */
export function bg2DButton(extra?: () => { label: string; checked: boolean; run: () => void }[]): HTMLElement {
  const cur = BG2D_LIST.find((g) => g.id === (S.disp.bg2d || 'default')) || BG2D_LIST[0];
  const b = h('button.btn.small.vp-bg2d', { type: 'button', title: `2D background: ${cur.label}`, 'aria-label': '2D background', html: swatch(cur.css) + '<span class="caret">▾</span>' });
  b.addEventListener('click', () => {
    const r = b.getBoundingClientRect();
    showMenu([
      ...BG2D_LIST.map((g) => ({ label: g.label, swatch: g.css, checked: (S.disp.bg2d || 'default') === g.id, run: () => setBg2D(g.id) })),
      ...(extra ? [{ sep: true } as any, ...extra()] : []),
    ], r.left, r.bottom + 2);
  });
  return b;
}
/** A row of background swatches (the current one ringed). `get`/`set` choose whose background it is. */
export function bgSwatches(get: () => Bg2D, set: (b: Bg2D) => void, o: { label?: string; compact?: boolean } = {}): HTMLElement {
  const row = h('div.bgsw-row' + (o.compact ? '.compact' : ''), { role: 'radiogroup', 'aria-label': o.label || 'Background' });
  if (!o.compact) row.append(h('span.dim', { text: o.label || 'Background' }));
  for (const g of BG2D_LIST) {
    const on = (get() || 'default') === g.id;
    const b = h('button.bgsw' + (on ? '.on' : ''), { type: 'button', title: 'Background: ' + g.label, role: 'radio', 'aria-checked': String(on), onclick: () => { set(g.id); row.querySelectorAll('.bgsw').forEach((x, i) => { const y = BG2D_LIST[i].id === g.id; x.classList.toggle('on', y); x.setAttribute('aria-checked', String(y)); }); } }, h('i', { style: { background: g.css } }));
    row.append(b);
  }
  // the view behind must not take these presses
  row.addEventListener('pointerdown', (e) => e.stopPropagation()); row.addEventListener('wheel', (e) => e.stopPropagation());
  return row;
}
