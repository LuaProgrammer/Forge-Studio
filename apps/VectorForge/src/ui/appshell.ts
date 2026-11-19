// Make the app feel like a desktop program, not a web page (SurfacePaint does the same): no browser shortcuts
// (print, find, reload, zoom, bookmarks…), no browser context menu (text fields get our own), no page zoom with
// Ctrl+wheel, no image/link dragging, no middle-click autoscroll.
import { contextMenu } from './ctxmenu';
import type { Keymap } from './keymap';

const EDIT_KEYS = new Set(['a', 'c', 'v', 'x', 'z', 'y']);
const isText = (t: EventTarget | null): t is HTMLInputElement | HTMLTextAreaElement =>
  (t instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'color', 'button', 'file'].includes(t.type)) || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);

export function installAppShell(keys: Keymap) {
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
