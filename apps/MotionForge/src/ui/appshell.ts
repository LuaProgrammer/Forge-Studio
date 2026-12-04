// Make the app feel like a desktop program, not a web page (cloned from VectorForge): no browser shortcuts (print,
// find, reload, zoom, bookmarks…), no browser context menu (text fields get our own, with spelling suggestions), no
// page zoom with Ctrl+wheel, no image or link dragging, no middle-click autoscroll, no back / forward.
import { contextMenu, type CtxItem } from './ctxmenu';
import { isSpellField, suggestionsFor, getSpeller, wordAt, type TextField } from './spellcheck';
import { readClipboard } from '../io/clipboard';
import { native } from '../io/neutralino';

const EDIT_KEYS = new Set(['a', 'c', 'v', 'x', 'z', 'y']);
const isText = (t: EventTarget | null): t is TextField =>
  (t instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'color', 'button', 'file'].includes(t.type)) || t instanceof HTMLTextAreaElement;

/**
 * Browser features a key would open (find bar, print, view source, downloads, history, bookmarks, reload, page zoom,
 * caret browsing…). These are turned off before anything else sees the key (capture phase), so a text box that keeps
 * its keys to itself can't let the browser's find bar through. Only the default action is stopped: the app's own
 * shortcuts on these keys still run.
 */
const BROWSER_KEYS = new Set(['f', 'g', 'p', 'u', 'j', 'h', 'd', 's', 'o', 'n', 't', 'w', 'r', 'l', 'k', 'e', 'b', 'i', '+', '=', '-', '_', '0']);

/** Replace a range as typing would, so Ctrl+Z still works. */
function replace(t: TextField, start: number, end: number, text: string) {
  t.focus();
  t.setSelectionRange(start, end);
  document.execCommand('insertText', false, text);
}

async function textMenu(t: TextField, x: number, y: number) {
  t.focus();
  const start = t.selectionStart ?? 0, end = t.selectionEnd ?? 0, sel = end > start;
  const items: CtxItem[] = [];
  if (isSpellField(t)) {
    const hit = wordAt(t.value, start);
    // A selection counts only when it is that one word.
    if (hit && (!sel || (start >= hit.start && end <= hit.end))) {
      const found = await suggestionsFor(hit.word);
      if (!t.isConnected) return;
      if (found) {
        items.push(...(found.length ? found.map((w) => ({ label: w, run: () => replace(t, hit.start, hit.end, w) })) : [{ label: 'No spelling suggestions', disabled: true }]), null);
      }
    }
  }
  const exec = (cmd: string) => { t.focus(); document.execCommand(cmd); };
  items.push(
    { label: 'Undo', icon: 'undo', key: 'Ctrl+Z', run: () => exec('undo') },
    null,
    { label: 'Cut', key: 'Ctrl+X', disabled: !sel || t.readOnly, run: () => exec('cut') },
    { label: 'Copy', key: 'Ctrl+C', disabled: !sel, run: () => exec('copy') },
    { label: 'Paste', key: 'Ctrl+V', disabled: t.readOnly, run: async () => { try { const s = await readClipboard(); t.focus(); document.execCommand('insertText', false, s); } catch { exec('paste'); } } },
    null,
    { label: 'Select All', key: 'Ctrl+A', run: () => { t.focus(); t.select(); } },
  );
  contextMenu(x, y, items);
}

export function installAppShell() {
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (['F1', 'F3', 'F5', 'F7', 'BrowserSearch', 'BrowserRefresh', 'BrowserBack', 'BrowserForward'].includes(e.key) || (e.key === 'F12' && native())) { e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && BROWSER_KEYS.has(k)) e.preventDefault();
  }, true);
  // Runs after the app's own key handling (bubble phase on window), so our commands still see every key.
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (/^f\d{1,2}$/i.test(e.key) && e.key !== 'F12') { e.preventDefault(); return; }
    if (e.ctrlKey || e.metaKey) {
      // Clipboard keys must reach the browser (the app pastes images through the paste event).
      if (['c', 'x', 'v'].includes(k) && !e.shiftKey && !e.altKey) return;
      if (isText(e.target) && EDIT_KEYS.has(k) && !e.altKey) return; // normal text editing
      if (e.key !== 'F12' && !(k === 'i' && e.shiftKey && !native())) e.preventDefault();
    }
    if (e.altKey && !isText(e.target)) e.preventDefault(); // no browser menu bar focus, no Alt+Left "back"
    if (e.key === 'Backspace' && !isText(e.target)) e.preventDefault();
  });
  window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  document.addEventListener('dragstart', (e) => { const t = e.target as Element; if (t instanceof HTMLImageElement || t instanceof HTMLAnchorElement || t instanceof SVGElement) e.preventDefault(); });
  // Middle-click autoscroll, and the mouse's back / forward buttons.
  for (const type of ['mousedown', 'mouseup', 'auxclick'] as const) document.addEventListener(type, (e) => { if ((e.button === 1 && type === 'mousedown') || e.button === 3 || e.button === 4) e.preventDefault(); });
  // Text fields first (capture): the panel or row around one must not open its own menu instead.
  document.addEventListener('contextmenu', (e) => {
    if (!isText(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    void textMenu(e.target, e.clientX, e.clientY);
  }, true);
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  // No drop-down of "things you typed before" under fields (the browser's autofill history).
  document.addEventListener('focusin', (e) => { if (e.target instanceof HTMLInputElement) e.target.autocomplete = 'off'; }, true);
  // Have the dictionary ready before the first right-click.
  document.addEventListener('focusin', (e) => { if (isSpellField(e.target)) void getSpeller().catch(() => {}); });
}
