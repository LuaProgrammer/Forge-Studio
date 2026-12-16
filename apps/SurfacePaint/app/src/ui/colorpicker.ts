// The suite's color picker (@forge/controls/colorpicker), used by every color swatch here (it takes over
// <input type="color">), with the color it started with beside the new one and the hex value under it. The input's value
// follows, with its usual 'input' (while dragging) and 'change' (when done) events, so everything that listened to the
// system picker still works.
import { h } from '../util';
import { ColorPicker } from '@forge/controls/colorpicker';
import { readColor, setColorMemory } from '@forge/controls/colorformat';
import { api } from '../io/api';
import { toast } from './toast';
import { PREFS, setPrefs } from '../core/prefs';

// (`colorMode`, the sliders' mode before 0.8, is the format until one is chosen.)
setColorMemory(() => ({ colorFormat: PREFS.colorFormat || PREFS.colorMode, colorPicker: PREFS.colorPicker }), (p) => { if (p.colorFormat || p.colorPicker) setPrefs({ ...(p.colorFormat ? { colorFormat: p.colorFormat } : {}), ...(p.colorPicker ? { colorPicker: p.colorPicker } : {}) }); });
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const plain = (v: string) => (/^#[0-9a-f]{6}$/i.test(v) ? v : '#ffffff');

let open: { el: HTMLElement; close: () => void } | null = null;

/** Pick a color from anywhere on the screen, also outside SurfacePaint's window: the desktop app reads the pixel
 *  under one click (the click itself does nothing else); in a browser, its own eyedropper. `live` gets the color under
 *  the mouse while picking. Resolves to the color, or null when canceled (right-click or Esc). */
export async function pickScreenColor(live?: (hex: string) => void): Promise<string | null> {
  const native = await api.info().then((i: any) => !!i.screenPick).catch(() => false);
  if (!native) {
    const ED = (window as any).EyeDropper;
    if (!ED) { toast('Picking from the screen needs the desktop app (or a Chromium browser).', 'bad'); return null; }
    try { return (await new ED().open()).sRGBHex; } catch { return null; }
  }
  // a cover over the app: the cursor is a crosshair here and a swatch follows it; outside the window the pick still works
  const sw = h('div.scrpick-sw'); const cover = h('div.scrpick', {}, sw, h('div.scrpick-tip', { text: 'Click anywhere on the screen to take its color · right-click or Esc to cancel' }));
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
  let start = plain(input.value), now = start;
  // a final value (eyedropper, typed hex, the old swatch) is also sent as 'input': color rows apply on 'input' and
  // only close the undo step on 'change', so a 'change' alone was dropped and the color went back when the picker closed
  const emit = (final = false) => {
    const was = input.value; input.value = now;
    if (final && input.value !== was) input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event(final ? 'change' : 'input', { bubbles: true }));
  };
  const swOld = h('span.cpk-sw', { title: 'Before: click to go back to it' }), swNew = h('span.cpk-sw', { title: 'Now' });
  const hexIn = h('input.txt.mono.cpk-hex', { type: 'text', spellcheck: 'false', 'aria-label': 'Color', title: 'Hex, or any color as text: rgb(), hsl(), a name' }) as HTMLInputElement;
  const show = () => { swOld.style.background = start; swNew.style.background = now; if (document.activeElement !== hexIn) hexIn.value = now.toUpperCase(); };
  const P = new ColorPicker({ alpha: false, get: () => ({ color: now, alpha: 1 }), set: (c, final) => { now = c.color; show(); emit(final); }, eyedropper: (live) => pickScreenColor(live) });
  const el = h('div.cpk' + (o.cls || ''), { role: 'dialog', 'aria-label': 'Color' }, P.el, h('div.cpk-foot', {}, h('div.cpk-sws', {}, swOld, swNew), hexIn));
  hexIn.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') hexIn.blur(); });
  hexIn.addEventListener('change', () => { const c = readColor(hexIn.value, 'hex'); if (c) P.take(c.color, 1, true); else show(); });
  swOld.addEventListener('click', () => P.take(start, 1, true));
  show();
  const sync = () => { start = now = plain(input.value); show(); P.take(now); };
  return { el, sync, commit: () => emit(true), start: () => start, value: () => now, destroy: () => P.destroy() };
}
/** Open the picker beside `anchor`; `input` is the color input it edits. */
export function openColorPicker(input: HTMLInputElement, anchor: HTMLElement = input) {
  open?.close();
  const P = colorPanel(input); const el = P.el; const start = P.start();
  const emit = (final: boolean) => { if (final) P.commit(); };
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect(); const pw = el.offsetWidth, ph = el.offsetHeight;
  el.style.left = clamp(r.left, 8, innerWidth - pw - 8) + 'px';
  el.style.top = (r.bottom + 4 + ph > innerHeight - 8 ? Math.max(8, r.top - ph - 4) : r.bottom + 4) + 'px';
  const outside = (e: PointerEvent) => { if (!el.contains(e.target as Node) && e.target !== input && !(e.target as HTMLElement).closest?.('.dd-list')) close(); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.dd-list')) { e.stopPropagation(); close(); } };
  const close = () => { if (open?.el !== el) return; open = null; el.remove(); P.destroy(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); if (input.value !== start) emit(true); };
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', key, true); });
  open = { el, close };
}

// every color input in the app opens this picker instead of the system one
document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t instanceof HTMLInputElement && t.type === 'color' && !t.disabled) { e.preventDefault(); if (open && (open as any).input === t) return; openColorPicker(t); }
}, true);
