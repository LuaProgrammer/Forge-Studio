// Make the app feel like a desktop program, not a web page (cloned from VectorForge): no browser shortcuts (print,
// find, reload, zoom, bookmarks…), no browser context menu (text fields get our own, with spelling suggestions), no
// page zoom with Ctrl+wheel, no image or link dragging, no middle-click autoscroll, no back / forward.
import { installTextMenus } from './spell/textmenu';
import { native } from '../io/neutralino';

const EDIT_KEYS = new Set(['a', 'c', 'v', 'x', 'z', 'y']);
const isText = (t: EventTarget | null): t is HTMLInputElement | HTMLTextAreaElement =>
  (t instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'color', 'button', 'file'].includes(t.type)) || t instanceof HTMLTextAreaElement;

/**
 * Browser features a key would open (find bar, print, view source, downloads, history, bookmarks, reload, page zoom,
 * caret browsing…). These are turned off before anything else sees the key (capture phase), so a text box that keeps
 * its keys to itself can't let the browser's find bar through. Only the default action is stopped: the app's own
 * shortcuts on these keys still run.
 */
const BROWSER_KEYS = new Set(['f', 'g', 'p', 'u', 'j', 'h', 'd', 's', 'o', 'n', 't', 'w', 'r', 'l', 'k', 'e', 'b', 'i', '+', '=', '-', '_', '0']);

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
  // Text fields get the app's own edit menu, with spelling corrections; nothing else has a browser menu.
  installTextMenus();
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  // No drop-down of "things you typed before" under fields (the browser's autofill history).
  document.addEventListener('focusin', (e) => { if (e.target instanceof HTMLInputElement) e.target.autocomplete = 'off'; }, true);
}
