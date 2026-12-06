// The status bar's toggles menu (VectorForge): right-click the bar to pick what it shows. Pointing at a row makes
// that item blink in the theme color; the choice is a preference.
import { Prefs, savePrefs } from '../state/prefs';
import { contextMenu, type CtxItem } from './ctxmenu';

/** What can be shown, in bar order; each element in the bar carries its key in data-sb. */
export const STATUS_ITEMS: [string, string][] = [
  ['zoom', 'Zoom'], ['transparent', 'Transparent background'], ['grid', 'Grid'], ['snap', 'Snapping'], ['rulers', 'Rulers & guides'], ['onion', 'Onion skin'], ['cells', 'Cell numbers (Sheet)'], ['sheetbg', 'Sheet background (Sheet)'],
  ['doc', 'Composition info'], ['pos', 'Pointer position'], ['hint', 'Tool hints'],
];
/** Where the second group (read-outs, not switches) starts. */
const READOUTS = 8;

const off = () => new Set<string>((Prefs.statusOff as string[] | undefined) || []);

export function applyStatusItems() {
  const bar = document.getElementById('status'); if (!bar) return;
  const hidden = off();
  for (const el of bar.querySelectorAll<HTMLElement>('[data-sb]')) el.classList.toggle('sb-off', hidden.has(el.dataset.sb!));
}
function set(hidden: Set<string>) { Prefs.statusOff = [...hidden]; savePrefs(); applyStatusItems(); }

function blink(k: string) {
  for (const el of document.querySelectorAll<HTMLElement>(`#status [data-sb="${k}"]`)) {
    el.classList.remove('sb-blink');
    void el.offsetWidth; // restart the animation
    el.classList.add('sb-blink');
    el.addEventListener('animationend', () => el.classList.remove('sb-blink'), { once: true });
  }
}

export function statusMenu(x: number, y: number) {
  const hidden = off();
  const items: CtxItem[] = [{ head: 'Show in the status bar' }, ...STATUS_ITEMS.map(([k, label]) => ({
    label, check: !hidden.has(k), keep: true, hover: () => blink(k),
    run: () => { const h = off(); if (h.has(k)) h.delete(k); else h.add(k); set(h); },
  })), null,
  { label: 'Show All', run: () => set(new Set()) },
  { label: 'Reset', run: () => set(new Set()) }];
  items.splice(1 + READOUTS, 0, null);
  contextMenu(x, y, items);
}

export function initStatusBar() {
  const bar = document.getElementById('status'); if (!bar) return;
  bar.oncontextmenu = (e) => { if ((e.target as HTMLElement).closest('input, select')) return; e.preventDefault(); statusMenu(e.clientX, e.clientY); };
  applyStatusItems();
}
