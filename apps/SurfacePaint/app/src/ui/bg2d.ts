// The 2D view's background choices (shared by the 2D bar's button and UV Editing's status panel).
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
