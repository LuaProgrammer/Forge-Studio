// The app's own colour picker, used by every colour swatch (it takes over <input type="color">): a saturation /
// brightness square, a hue bar, an eyedropper, the hex value, and sliders in RGB, HSV or HSL. The button beside the
// values switches between them; the choice is kept (Preferences). The input's value follows, with its usual 'input'
// (while dragging) and 'change' (when done) events, so everything that listened to the system picker still works.
import { h } from '../util';
import { api } from '../io/api';
import { toast } from './toast';
import { PREFS, setPrefs } from '../core/prefs';
import { icon } from './icons';

type Mode = 'rgb' | 'hsv' | 'hsl';
const MODES: Mode[] = ['rgb', 'hsv', 'hsl'];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const hex2 = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
function hexToRgb(hx: string): [number, number, number] { const m = /^#?([0-9a-f]{6})$/i.exec(hx.trim()); if (!m) return [0, 0, 0]; const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
const rgbToHex = (r: number, g: number, b: number) => '#' + hex2(r) + hex2(g) + hex2(b);
/** h 0-360, s / v 0-1 → r g b 0-255. */
function hsvToRgb(hh: number, s: number, v: number): [number, number, number] {
  const f = (n: number) => { const k = (n + hh / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hh = 0; if (d) hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(hh * 60 + 360) % 360, mx ? d / mx : 0, mx];
}
const hsvToHsl = (hh: number, s: number, v: number): [number, number, number] => { const l = v * (1 - s / 2); return [hh, l === 0 || l === 1 ? 0 : (v - l) / Math.min(l, 1 - l), l]; };
const hslToHsv = (hh: number, s: number, l: number): [number, number, number] => { const v = l + s * Math.min(l, 1 - l); return [hh, v ? 2 * (1 - l / v) : 0, v]; };

let open: { el: HTMLElement; close: () => void } | null = null;

/** Pick a colour from anywhere on the screen, also outside SurfacePaint's window: the desktop app reads the pixel
 *  under one click (the click itself does nothing else); in a browser, its own eyedropper. `live` gets the colour under
 *  the mouse while picking. Resolves to the colour, or null when cancelled (right-click or Esc). */
export async function pickScreenColor(live?: (hex: string) => void): Promise<string | null> {
  const native = await api.info().then((i: any) => !!i.screenPick).catch(() => false);
  if (!native) {
    const ED = (window as any).EyeDropper;
    if (!ED) { toast('Picking from the screen needs the desktop app (or a Chromium browser).', 'bad'); return null; }
    try { return (await new ED().open()).sRGBHex; } catch { return null; }
  }
  // a cover over the app: the cursor is a crosshair here and a swatch follows it; outside the window the pick still works
  const sw = h('div.scrpick-sw'); const cover = h('div.scrpick', {}, sw, h('div.scrpick-tip', { text: 'Click anywhere on the screen to take its colour · right-click or Esc to cancel' }));
  document.body.append(cover);
  const mv = (e: PointerEvent) => { sw.style.left = e.clientX + 16 + 'px'; sw.style.top = e.clientY + 16 + 'px'; };
  cover.addEventListener('pointermove', mv);
  let done = false;
  const poll = async () => {
    while (!done) {
      try { const r = await fetch('/api/screen-color', { cache: 'no-store' }); if (r.ok && !done) { const j = await r.json(); if (!done) { sw.style.background = j.hex; live?.(j.hex); } } } catch { /* */ }
      await new Promise((r) => setTimeout(r, 40));
    }
  };
  void poll();
  try {
    const r = await fetch('/api/screen-pick', { method: 'POST' }); const j = await r.json();
    return j.hex || null;
  } catch { return null; } finally { done = true; cover.remove(); }
}

/** The picker's body, for the popup and for other windows that show it in place (the Gradient Editor): it edits
 *  `input`'s value (sending its 'input' / 'change' events). `sync()` reads the input again after it was changed
 *  from outside; `commit()` sends the final 'change'. */
export function colorPanel(input: HTMLInputElement, o: { cls?: string } = {}) {
  let [hh, s, v] = rgbToHsv(...hexToRgb(input.value || '#ffffff'));
  let start = input.value;
  const mode = (): Mode => (MODES.includes(PREFS.colorMode as Mode) ? (PREFS.colorMode as Mode) : 'rgb');
  const sv = h('div.cpk-sv', {}, h('div.cpk-sv-knob'));
  const hue = h('div.cpk-hue', {}, h('div.cpk-hue-knob'));
  const swOld = h('span.cpk-sw', { title: 'Before', style: { background: start } as any });
  const swNew = h('span.cpk-sw');
  const hexIn = h('input.txt.mono.cpk-hex', { type: 'text', spellcheck: 'false', 'aria-label': 'Hex colour' }) as HTMLInputElement;
  const drop = h('button.ib.mini', { type: 'button', title: 'Pick a colour from anywhere on the screen', html: icon('picker', 14) });
  const modeBtn = h('button.cpk-mode', { type: 'button', title: 'Switch the sliders: RGB, HSV, HSL (remembered)' });
  const rows = h('div.cpk-rows');
  const el = h('div.cpk' + (o.cls || ''), { role: 'dialog', 'aria-label': 'Colour' }, sv, h('div.cpk-mid', {}, drop, h('div.cpk-sws', {}, swOld, swNew), hue), rows, h('div.cpk-foot', {}, hexIn, modeBtn));
  const hex = () => rgbToHex(...hsvToRgb(hh, s, v));
  // a final value (eyedropper, typed hex, the old swatch) is also sent as 'input': colour rows apply on 'input' and
  // only close the undo step on 'change', so a 'change' alone was dropped and the colour went back when the picker closed
  const emit = (final = false) => {
    const was = input.value; input.value = hex();
    if (final && input.value !== was) input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event(final ? 'change' : 'input', { bubbles: true }));
  };
  // the three sliders of the chosen mode
  const comps = () => {
    const m = mode();
    if (m === 'rgb') { const c = hsvToRgb(hh, s, v); return [{ l: 'R', max: 255, val: c[0] }, { l: 'G', max: 255, val: c[1] }, { l: 'B', max: 255, val: c[2] }]; }
    if (m === 'hsv') return [{ l: 'H', max: 360, val: hh }, { l: 'S', max: 100, val: s * 100 }, { l: 'V', max: 100, val: v * 100 }];
    const c = hsvToHsl(hh, s, v); return [{ l: 'H', max: 360, val: c[0] }, { l: 'S', max: 100, val: c[1] * 100 }, { l: 'L', max: 100, val: c[2] * 100 }];
  };
  const setComp = (i: number, x: number) => {
    const m = mode(); const cs = comps().map((c) => c.val); cs[i] = x;
    if (m === 'rgb') [hh, s, v] = rgbToHsv(cs[0], cs[1], cs[2]);
    else if (m === 'hsv') { hh = cs[0]; s = cs[1] / 100; v = cs[2] / 100; }
    else [hh, s, v] = hslToHsv(cs[0], cs[1] / 100, cs[2] / 100);
    draw(); emit();
  };
  const buildRows = () => {
    rows.innerHTML = '';
    comps().forEach((c, i) => {
      const range = h('input.cpk-range', { type: 'range', min: 0, max: c.max, step: 1, 'aria-label': c.l }) as HTMLInputElement;
      const num = h('input.txt.mono.cpk-num', { type: 'number', min: 0, max: c.max, step: 1, 'aria-label': c.l }) as HTMLInputElement;
      range.addEventListener('input', () => setComp(i, +range.value));
      range.addEventListener('change', () => emit(true));
      num.addEventListener('keydown', (e) => e.stopPropagation());
      num.addEventListener('change', () => { setComp(i, clamp(+num.value || 0, 0, c.max)); emit(true); });
      rows.appendChild(h('div.cpk-row', {}, h('span.cpk-l', { text: c.l }), range, num));
    });
    modeBtn.innerHTML = ''; modeBtn.append(h('span', { text: mode().toUpperCase() }), h('span.cpk-sw-ic', { html: icon('chevronDown', 9) }));
  };
  const draw = () => {
    const pure = rgbToHex(...hsvToRgb(hh, 1, 1));
    sv.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${pure})`;
    (sv.firstChild as HTMLElement).style.left = s * 100 + '%'; (sv.firstChild as HTMLElement).style.top = (1 - v) * 100 + '%';
    (hue.firstChild as HTMLElement).style.left = (hh / 360) * 100 + '%';
    swNew.style.background = hex(); if (document.activeElement !== hexIn) hexIn.value = hex().toUpperCase();
    // slider values and their tracks (each shows what moving it does)
    const cs = comps(); const ranges = rows.querySelectorAll<HTMLInputElement>('.cpk-range'), nums = rows.querySelectorAll<HTMLInputElement>('.cpk-num');
    cs.forEach((c, i) => {
      if (!ranges[i]) return; ranges[i].value = String(Math.round(c.val)); if (document.activeElement !== nums[i]) nums[i].value = String(Math.round(c.val));
      const at = (x: number) => { const vals = cs.map((q) => q.val); vals[i] = x; const m = mode();
        return m === 'rgb' ? rgbToHex(vals[0], vals[1], vals[2]) : m === 'hsv' ? rgbToHex(...hsvToRgb(vals[0], vals[1] / 100, vals[2] / 100)) : rgbToHex(...hsvToRgb(...hslToHsv(vals[0], vals[1] / 100, vals[2] / 100))); };
      const stops = (c.l === 'H' ? [0, 60, 120, 180, 240, 300, 360] : [0, c.max / 2, c.max]).map((x) => at(x));
      ranges[i].style.setProperty('--trk', `linear-gradient(to right, ${stops.join(', ')})`);
    });
  };
  const drag = (area: HTMLElement, fn: (fx: number, fy: number) => void) => area.addEventListener('pointerdown', (e) => {
    e.preventDefault(); area.setPointerCapture(e.pointerId);
    const go = (ev: PointerEvent) => { const r = area.getBoundingClientRect(); fn(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)); draw(); emit(); };
    go(e);
    const up = () => { area.removeEventListener('pointermove', go); area.removeEventListener('pointerup', up); emit(true); };
    area.addEventListener('pointermove', go); area.addEventListener('pointerup', up);
  });
  drag(sv, (fx, fy) => { s = fx; v = 1 - fy; });
  drag(hue, (fx) => { hh = fx * 359.9; });
  hexIn.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') hexIn.blur(); });
  hexIn.addEventListener('change', () => { const t = hexIn.value.trim().replace(/^#?/, '#'); if (/^#[0-9a-f]{6}$/i.test(t)) { [hh, s, v] = rgbToHsv(...hexToRgb(t)); draw(); emit(true); } else draw(); });
  modeBtn.addEventListener('click', () => { const m = MODES[(MODES.indexOf(mode()) + 1) % MODES.length]; setPrefs({ colorMode: m }); buildRows(); draw(); });
  drop.addEventListener('click', async () => {
    const hexv = await pickScreenColor((live) => { [hh, s, v] = rgbToHsv(...hexToRgb(live)); draw(); });
    if (hexv) { [hh, s, v] = rgbToHsv(...hexToRgb(hexv)); draw(); emit(true); } else { [hh, s, v] = rgbToHsv(...hexToRgb(input.value || start)); draw(); }
  });
  swOld.addEventListener('click', () => { [hh, s, v] = rgbToHsv(...hexToRgb(start)); draw(); emit(true); });
  buildRows(); draw();
  const sync = () => { start = input.value; swOld.style.background = start; [hh, s, v] = rgbToHsv(...hexToRgb(input.value || '#ffffff')); draw(); };
  return { el, sync, commit: () => emit(true), start: () => start, value: hex };
}
/** Open the picker beside `anchor`; `input` is the colour input it edits. */
export function openColorPicker(input: HTMLInputElement, anchor: HTMLElement = input) {
  open?.close();
  const P = colorPanel(input); const el = P.el; const start = P.start();
  const emit = (final: boolean) => { if (final) P.commit(); };
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect(); const pw = el.offsetWidth, ph = el.offsetHeight;
  el.style.left = clamp(r.left, 8, innerWidth - pw - 8) + 'px';
  el.style.top = (r.bottom + 4 + ph > innerHeight - 8 ? Math.max(8, r.top - ph - 4) : r.bottom + 4) + 'px';
  const outside = (e: PointerEvent) => { if (!el.contains(e.target as Node) && e.target !== input) close(); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const close = () => { if (open?.el !== el) return; open = null; el.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); if (input.value !== start) emit(true); };
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', key, true); });
  open = { el, close };
}

// every colour input in the app opens this picker instead of the system one
document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t instanceof HTMLInputElement && t.type === 'color' && !t.disabled) { e.preventDefault(); if (open && (open as any).input === t) return; openColorPicker(t); }
}, true);
