import { installScrollPad } from './scrollpad';
// Make the app feel like a desktop program, not a web page (SurfacePaint does the same): no browser shortcuts
// (print, find, reload, zoom, bookmarks…), no browser context menu (text fields get our own), no page zoom with
// Ctrl+wheel, no image/link dragging, no middle-click autoscroll.
import { contextMenu } from './ctxmenu';
import type { Keymap } from './keymap';

const EDIT_KEYS = new Set(['a', 'c', 'v', 'x', 'z', 'y']);
const isText = (t: EventTarget | null): t is HTMLInputElement | HTMLTextAreaElement =>
  (t instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'color', 'button', 'file'].includes(t.type)) || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);

/**
 * Browser features a key would open (find bar, print, view source, downloads, history, bookmarks, reload, page zoom,
 * caret browsing…). These are turned off before anything else sees the key (capture phase), so a text box or a panel
 * that keeps its keys to itself (the Find panel's own field, for one) can't let the browser's find bar through — only
 * the default action is stopped: the app's own shortcuts on these keys still run.
 */
const BROWSER_KEYS = new Set(['f', 'g', 'p', 'u', 'j', 'h', 'd', 's', 'o', 'n', 't', 'r', 'l', 'k', 'e', '+', '=', '-', '_', '0']);
const RICH_TEXT_KEYS = new Set(['b', 'i', 'u']);

export function installAppShell(keys: Keymap) {
  installScrollPad();
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (e.key === 'F3' || e.key === 'F5' || e.key === 'F7' || e.key === 'BrowserSearch' || e.key === 'BrowserRefresh') { e.preventDefault(); return; }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    // Bold / italic / underline stay with rich text being typed.
    if (RICH_TEXT_KEYS.has(k) && isText(e.target) && !e.shiftKey) return;
    if (BROWSER_KEYS.has(k)) e.preventDefault();
  }, true);
  // Runs after the app's own key handling (bubble phase on window), so our commands still see every key.
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (/^f\d{1,2}$/i.test(e.key) && e.key !== 'F12') { e.preventDefault(); return; }
    if (e.ctrlKey || e.metaKey) {
      // Clipboard keys must reach the browser (the app copies and pastes through its copy/paste events).
      if (['c', 'x', 'v'].includes(k) && !e.shiftKey && !e.altKey) return;
      if (isText(e.target) && EDIT_KEYS.has(k) && !e.shiftKey && !e.altKey) return; // normal text editing
      e.preventDefault();
    }
    if (e.altKey && !isText(e.target)) e.preventDefault(); // no browser menu bar focus
    if (e.key === 'Backspace' && !isText(e.target)) e.preventDefault();
  });
  window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  // A focused text box (a number box, a dropdown's text, any field) owns the wheel while the pointer is over it: the
  // panel or window around it doesn't scroll. The box's own wheel handling (stepping a value or an option) still runs.
  let lastWheel = 0;
  window.addEventListener('wheel', (e) => {
    let f = document.activeElement as HTMLElement | null;
    // Panels often rebuild when a value changes, which drops the focus mid-gesture: while the wheel keeps turning,
    // the box now under the pointer (the same field, rebuilt) takes it over, so the panel still doesn't scroll.
    if ((!f || f === document.body) && performance.now() - lastWheel < 800) {
      const inp = (e.target as Element | null)?.closest?.('.dd, .nb')?.querySelector('input.dd-in, input.nb-in') as HTMLInputElement | null;
      if (inp && !inp.disabled) { inp.focus({ preventScroll: true }); f = inp; }
    }
    if (!f || !(f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement || f instanceof HTMLSelectElement) || f.disabled) return;
    if (f instanceof HTMLInputElement && ['checkbox', 'radio', 'range', 'button', 'submit', 'color', 'file'].includes(f.type)) return;
    const t = e.target as Node | null;
    const owner = f.closest('.nb, .dd, .field, .ci, .colorinput') ?? f;
    if (!t || !owner.contains(t)) return;
    if (f instanceof HTMLTextAreaElement && f.scrollHeight > f.clientHeight) f.scrollTop += e.deltaY;
    e.preventDefault();
    lastWheel = performance.now();
    // If the step rebuilt the panel, give the focus back to the box now under the pointer (the same field).
    const { clientX: x, clientY: y } = e;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const a = document.activeElement;
      if (a && a !== document.body) return;
      const inp = document.elementFromPoint(x, y)?.closest('.dd, .nb')?.querySelector('input.dd-in, input.nb-in') as HTMLInputElement | null;
      if (inp && !inp.disabled) inp.focus({ preventScroll: true });
    }));
  }, { passive: false, capture: true });
  document.addEventListener('dragstart', (e) => { const t = e.target as HTMLElement; if (t instanceof HTMLImageElement || t instanceof HTMLAnchorElement || (t instanceof HTMLElement && t.tagName === 'svg')) e.preventDefault(); });
  document.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const t = e.target;
    if (!isText(t) || !(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) return;
    // Text fields: a small edit menu of our own.
    t.focus();
    const sel = (t.selectionEnd ?? 0) > (t.selectionStart ?? 0);
    const exec = (cmd: string) => { t.focus(); document.execCommand(cmd); };
    // A number box with a default offers it first.
    const nb = (t.closest('.nb') as (HTMLElement & { __nb?: { defaultValue(): number | null; defaultText(): string; reset(): void } }) | null)?.__nb;
    const reset = nb && nb.defaultValue() !== null ? [{ label: `Reset to default (${nb.defaultText()})`, icon: 'undo' as const, run: () => nb.reset() }, null] : [];
    contextMenu(e.clientX, e.clientY, [
      ...reset,
      { label: 'Undo', icon: 'undo', key: 'Ctrl+Z', run: () => exec('undo') },
      null,
      { label: 'Cut', key: 'Ctrl+X', disabled: !sel || t.readOnly, run: () => exec('cut') },
      { label: 'Copy', key: 'Ctrl+C', disabled: !sel, run: () => exec('copy') },
      { label: 'Paste', key: 'Ctrl+V', disabled: t.readOnly, run: async () => { try { const s = await navigator.clipboard.readText(); t.focus(); document.execCommand('insertText', false, s); } catch { exec('paste'); } } },
      null,
      { label: 'Select All', key: 'Ctrl+A', run: () => t.select() },
    ], keys);
  });
}
