// Colour palettes beside the colour picker: named palettes kept for every project (Preferences storage), one palette
// saved inside the project ("This project": a model's own colours), and the recent colours. Click a swatch to use it,
// + adds the current colour, right-click a swatch to remove it; the menu makes, renames and deletes palettes.
import { S } from '../core/state';
import { PREFS, setPrefs } from '../core/prefs';
import { h, bus } from '../util';
import { icon } from './icons';
import { showMenuBeside, showMenu, MenuItem } from './widgets';
import { askText } from './commands';

export interface Palette { name: string; colors: string[] }
const recent = (): string[] => { try { return JSON.parse(localStorage.getItem('sp.recent') || '[]'); } catch { return []; } };
const globals = (): Palette[] => (Array.isArray(PREFS.palettes) ? PREFS.palettes : []);
const project = (): string[] => ((S as any).palette ||= []) as string[];
/** Which palette is shown: 'recent', 'project', or a global palette's name. */
const current = () => PREFS.paletteSel || 'project';
function colorsOf(sel: string): string[] | null {
  if (sel === 'recent') return recent();
  if (sel === 'project') return project();
  return globals().find((p) => p.name === sel)?.colors || null;
}
function savePalettes(list: Palette[]) { setPrefs({ palettes: list.map((p) => ({ name: p.name, colors: [...p.colors] })) }); }
function changed(sel: string) { if (sel === 'project') S.dirty = true; bus.emit('palettes'); }
const norm = (c: string) => c.toLowerCase();

/** The palette strip: a palette picker and its swatches. `apply` uses a colour, `get` is the colour shown now. */
export function paletteStrip(apply: (c: string) => void, get: () => string): HTMLElement {
  const box = h('div.pal');
  const draw = () => {
    box.innerHTML = '';
    let sel = current(); if (!colorsOf(sel)) sel = 'project';
    const cols = colorsOf(sel)!;
    const label = sel === 'recent' ? 'Recent' : sel === 'project' ? 'This project' : sel;
    const pick = h('button.pal-name', { type: 'button', title: 'Pick a palette, or make a new one', html: icon('chevronDown', 10) }, h('span', { text: label }));
    pick.addEventListener('click', () => showMenuBeside(menu(sel), pick));
    const add = sel === 'recent' ? null : h('button.pal-add', { type: 'button', title: 'Add the current colour to this palette', html: icon('plus', 12) });
    add?.addEventListener('click', () => { const c = norm(get()); if (!cols.includes(c)) { cols.push(c); if (sel !== 'project') savePalettes(globals()); changed(sel); } });
    const sw = cols.map((c) => {
      const b = h('button.pal-sw', { type: 'button', title: `${c.toUpperCase()} · click to use${sel === 'recent' ? '' : ' · right-click to remove'}`, style: { background: c } as any });
      if (norm(get()) === norm(c)) b.classList.add('on');
      b.addEventListener('click', () => apply(c));
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault(); if (sel === 'recent') return;
        showMenu([{ label: 'Remove from the palette', icon: 'trash', run: () => { const i = cols.indexOf(c); if (i >= 0) cols.splice(i, 1); if (sel !== 'project') savePalettes(globals()); changed(sel); } }], e.clientX, e.clientY);
      });
      return b;
    });
    box.append(h('div.pal-head', {}, pick, h('div.grow'), add || ''),
      h('div.pal-sws', {}, ...sw, cols.length ? '' : h('span.dim.pal-empty', { text: sel === 'recent' ? 'Colours you use show up here.' : 'Empty: press + to add the current colour.' })));
  };
  const off = bus.on('palettes', () => { if (!box.isConnected) { off(); return; } draw(); });
  draw();
  return box;
}

function menu(sel: string): MenuItem[] {
  const pick = (v: string) => { setPrefs({ paletteSel: v }); bus.emit('palettes'); };
  const isGlobal = sel !== 'recent' && sel !== 'project';
  return [
    { head: 'Palettes' },
    { label: 'This project', checked: sel === 'project', run: () => pick('project') },
    ...globals().map((p) => ({ label: p.name, checked: sel === p.name, run: () => pick(p.name) })),
    { label: 'Recent', checked: sel === 'recent', run: () => pick('recent') },
    { sep: true },
    { label: 'New palette…', icon: 'plus', run: async () => {
      const n = (await askText('New palette', 'Name', 'My colours', 'Create'))?.trim(); if (!n) return;
      const list = globals(); if (list.some((p) => p.name === n) || n === 'project' || n === 'recent') { pick(n); return; }
      // starts with the colours of the palette shown now
      list.push({ name: n, colors: [...(colorsOf(sel) || [])] }); savePalettes(list); pick(n);
    } },
    { label: 'Copy to a palette for every project…', icon: 'duplicate', disabled: isGlobal, run: async () => {
      const n = (await askText('Keep these colours for every project', 'Palette name', 'My colours', 'Save'))?.trim(); if (!n) return;
      const list = globals(); const ex = list.find((p) => p.name === n); const cols = colorsOf(sel) || [];
      if (ex) { for (const c of cols) if (!ex.colors.includes(c)) ex.colors.push(c); } else list.push({ name: n, colors: [...cols] });
      savePalettes(list); pick(n);
    } },
    { label: 'Rename…', icon: 'rename', disabled: !isGlobal, run: async () => {
      const n = (await askText('Rename palette', 'Name', sel, 'Rename'))?.trim(); if (!n || n === sel) return;
      const list = globals(); const p = list.find((x) => x.name === sel); if (!p) return; p.name = n; savePalettes(list); pick(n);
    } },
    { label: 'Delete palette', icon: 'trash', disabled: !isGlobal, run: () => { savePalettes(globals().filter((p) => p.name !== sel)); pick('project'); } },
  ];
}
