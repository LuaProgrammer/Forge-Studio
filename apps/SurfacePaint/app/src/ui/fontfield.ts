// The Font row: a box that opens a list of fonts you can type to search, each name drawn in its own face. System UI
// comes first, then the fonts every computer has and the ones installed on this PC (read again each time the app
// starts). The wheel over the box steps through them, like over every dropdown.
import { BASE_FONTS, FONTS, loadFontList, cssFamily, fontLabel } from '../core/fonts';
import { h } from '../util';

let closeOpen: (() => void) | null = null;

export function fontField(get: () => string, pick: (family: string) => void) {
  const box = h('button.sel.font-box', { type: 'button', 'aria-label': 'Font', 'aria-haspopup': 'listbox', title: 'Font (click, then type to search)', 'data-wheel': '' }) as HTMLButtonElement;
  const all = () => { const list = [...BASE_FONTS, ...FONTS.families]; return list.includes(get()) ? list : [get(), ...list]; };
  const show = () => { box.textContent = fontLabel(get()); };
  const choose = (f: string) => { if (f !== get()) pick(f); show(); };
  const open = () => {
    closeOpen?.();
    const q = h('input.font-q', { type: 'text', placeholder: 'Search fonts', 'aria-label': 'Search fonts', spellcheck: 'false' }) as HTMLInputElement;
    const items = h('div.font-items', { role: 'listbox' });
    const pop = h('div.font-pop', {}, q, items);
    let shown: string[] = [], at = 0;
    const mark = () => { [...items.children].forEach((c, i) => c.classList.toggle('on', i === at)); (items.children[at] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' }); };
    const fill = () => {
      const find = q.value.trim().toLowerCase();
      shown = all().filter((f) => fontLabel(f).toLowerCase().includes(find));
      at = find ? 0 : Math.max(0, shown.indexOf(get()));
      items.replaceChildren(...shown.map((f) => {
        // a font the text uses that this PC doesn't have (known once the list has been read) says so
        const missing = FONTS.loaded && !FONTS.error && !BASE_FONTS.includes(f) && !FONTS.families.includes(f);
        const b = h('button.font-it', { type: 'button', role: 'option', 'data-font': f },
          h('span', { text: fontLabel(f), style: { fontFamily: `${cssFamily(f)}, sans-serif` } }), missing ? h('em', { text: 'missing' }) : null);
        b.addEventListener('click', () => { close(); choose(f); });
        return b;
      }));
      if (!shown.length) items.append(h('div.font-none', { text: 'No font by that name' }));
      mark();
    };
    const outside = (e: Event) => { if (!pop.contains(e.target as Node) && e.target !== box) close(); };
    const gone = () => close();
    const close = () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', gone); pop.remove(); if (closeOpen === close) closeOpen = null; };
    q.addEventListener('input', fill);
    q.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, Math.min(shown.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); const f = shown[at]; close(); if (f) choose(f); box.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); box.focus(); }
    });
    document.body.append(pop);
    closeOpen = close;
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', gone);
    // under the box, or above it when there is more room there
    const r = box.getBoundingClientRect(), w = 250, below = innerHeight - r.bottom - 10, above = r.top - 10, up = below < 220 && above > below;
    pop.style.width = w + 'px';
    pop.style.left = Math.max(6, Math.min(innerWidth - w - 6, r.right - w)) + 'px';
    pop.style.maxHeight = Math.min(360, up ? above : below) + 'px';
    if (up) pop.style.bottom = innerHeight - r.top + 2 + 'px'; else pop.style.top = r.bottom + 2 + 'px';
    fill(); q.focus();
    if (!FONTS.loaded) loadFontList().then(() => { if (pop.isConnected) fill(); });
  };
  box.addEventListener('click', open);
  (box as any).__wheelStep = (dir: number) => { const list = all(); const next = list[list.indexOf(get()) + dir]; if (next) choose(next); };
  show();
  if (!FONTS.loaded) loadFontList();
  return h('div.sl.select', {}, h('label.sl-lab', { text: 'Font' }), box);
}
