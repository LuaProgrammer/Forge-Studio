// The right-click menu of every text box: spelling corrections (for the word under the pointer, which gets selected),
// then Undo, Cut, Copy, Paste and Select All.
import { contextMenu, type CtxItem } from '../ctxmenu';
import type { Keymap } from '../keymap';
import { getSpeller, suggestionsFor } from './speller';
import { isSpellBox, select, selectionOf, textBoxOf, wordUnder, type TextBox } from './textfield';

type NumberBox = HTMLElement & { __nb?: { defaultValue(): number | null; defaultText(): string; reset(): void } };

export async function textMenu(box: TextBox, e: MouseEvent, keys?: Keymap) {
  const x = e.clientX, y = e.clientY;
  const hit = isSpellBox(box) ? wordUnder(box, e) : null;
  box.focus();
  const items: CtxItem[] = [];
  if (hit) {
    const [a, b] = selectionOf(box);
    // A longer selection around the pointer stays as it is (for Cut / Copy).
    if (!(b > a && (a < hit.start || b > hit.end))) {
      const found = await suggestionsFor(hit.word);
      if (!box.isConnected) return;
      if (found) {
        select(box, hit.start, hit.end);
        const replace = (w: string) => () => { select(box, hit.start, hit.end); document.execCommand('insertText', false, w); };
        items.push(...(found.length ? found.map((w) => ({ label: w, run: replace(w) })) : [{ label: 'No spelling suggestions', disabled: true }]), null);
      }
    }
  }
  const [a, b] = selectionOf(box), sel = b > a, ro = (box as HTMLInputElement).readOnly === true;
  const exec = (cmd: string) => { box.focus(); document.execCommand(cmd); };
  // A number box with a default offers it first.
  const nb = (box.closest('.nb') as NumberBox | null)?.__nb;
  if (nb && nb.defaultValue() !== null) items.unshift({ label: `Reset to default (${nb.defaultText()})`, icon: 'undo', run: () => nb.reset() }, null);
  items.push(
    { label: 'Undo', icon: 'undo', key: 'Ctrl+Z', run: () => exec('undo') },
    null,
    { label: 'Cut', key: 'Ctrl+X', disabled: !sel || ro, run: () => exec('cut') },
    { label: 'Copy', key: 'Ctrl+C', disabled: !sel, run: () => exec('copy') },
    { label: 'Paste', key: 'Ctrl+V', disabled: ro, run: async () => { try { const s = await navigator.clipboard.readText(); box.focus(); document.execCommand('insertText', false, s); } catch { exec('paste'); } } },
    null,
    { label: 'Select All', key: 'Ctrl+A', run: () => exec('selectAll') },
  );
  // The box keeps the focus while the menu is used (the canvas text box closes when it loses it).
  contextMenu(x, y, items, keys, {}, { keepFocus: true });
}

export function installTextMenus(keys?: Keymap) {
  document.addEventListener('contextmenu', (e) => {
    const box = textBoxOf(e.target);
    if (!box) return;
    e.preventDefault();
    // Not the panel's or canvas's own menu as well.
    e.stopPropagation();
    void textMenu(box, e, keys);
  }, true);
  // Have the dictionary ready before the first right-click.
  document.addEventListener('focusin', (e) => { const box = textBoxOf(e.target); if (box && isSpellBox(box)) void getSpeller().catch(() => {}); });
}
