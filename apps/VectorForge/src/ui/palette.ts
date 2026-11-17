// Command palette (Inkscape's “?”, SurfacePaint's Ctrl+Shift+P): type to find any command (menus, tools, panels,
// extensions), ↑ ↓ to pick, Enter to run. Recently run commands come first; shortcuts show as keycaps.
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';
import { PREFS, setPrefs } from './prefs';

let open: HTMLElement | null = null;

/** Order-preserving subsequence match with a score: word starts and runs count most. */
function score(text: string, q: string): number {
  const t = text.toLowerCase();
  if (!q) return 1;
  const i = t.indexOf(q);
  if (i >= 0) return 1000 - i + (i === 0 || t[i - 1] === ' ' ? 200 : 0);
  let s = 0, j = 0, run = 0;
  for (let k = 0; k < t.length && j < q.length; k++) {
    if (t[k] === q[j]) { j++; run++; s += 2 + run + (k === 0 || t[k - 1] === ' ' ? 6 : 0); } else run = 0;
  }
  return j === q.length ? s : 0;
}

export function commandPalette(keys: Keymap, icons: Record<string, IconName>) {
  if (open) { open.remove(); open = null; return; }
  const input = h('input', { type: 'text', class: 'pal-in', placeholder: 'Type a command…', spellcheck: 'false' });
  const list = h('div', { class: 'pal-list' });
  const back = h('div', { class: 'pal-back' }, h('div', { class: 'pal' }, h('div', { class: 'pal-head' }, svgIcon(ICONS.search, 14), input), list));
  let rows: { id: string; el: HTMLElement }[] = [];
  let cur = 0;
  const close = () => { back.remove(); open = null; };
  const run = (id: string) => {
    close();
    setPrefs({ paletteRecent: [id, ...(PREFS.paletteRecent ?? []).filter((x) => x !== id)].slice(0, 12) });
    keys.run(id);
  };
  const pick = (i: number) => { cur = Math.max(0, Math.min(rows.length - 1, i)); rows.forEach((r, k) => r.el.classList.toggle('on', k === cur)); rows[cur]?.el.scrollIntoView({ block: 'nearest' }); };
  const fill = () => {
    const q = input.value.trim().toLowerCase();
    const recent = PREFS.paletteRecent ?? [];
    const found = [...keys.actions.values()]
      .map((a) => ({ a, s: Math.max(score(a.label, q), score(`${a.cat} ${a.label}`, q) * 0.8) + (recent.includes(a.id) ? 400 - recent.indexOf(a.id) * 10 : 0) }))
      .filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s || x.a.label.localeCompare(y.a.label))
      .slice(0, 60);
    rows = found.map(({ a }) => {
      const on = !a.enabled || a.enabled();
      const k = keys.label(a.id);
      const el = h('button', { class: `pal-row${on ? '' : ' off'}` },
        icons[a.id] ? svgIcon(ICONS[icons[a.id]], 15) : h('i', { class: 'pal-noicon' }),
        h('span', { class: 'pal-l' }, a.label.replace(/…$/, '')), h('span', { class: 'pal-cat' }, recent.includes(a.id) && !q ? 'Recent' : a.cat), k ? h('kbd', {}, k) : null);
      el.onclick = () => { if (on) run(a.id); };
      el.onpointermove = () => pick(rows.findIndex((r) => r.el === el));
      return { id: a.id, el };
    });
    list.replaceChildren(...(rows.length ? rows.map((r) => r.el) : [h('div', { class: 'pal-none' }, 'No command matches')]));
    pick(0);
  };
  input.oninput = fill;
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown') { e.preventDefault(); pick(cur + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); pick(cur - 1); }
    else if (e.key === 'PageDown') { e.preventDefault(); pick(cur + 8); }
    else if (e.key === 'PageUp') { e.preventDefault(); pick(cur - 8); }
    else if (e.key === 'Enter') { e.preventDefault(); const r = rows[cur]; if (r && !r.el.classList.contains('off')) run(r.id); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
  back.onpointerdown = (e) => { if (e.target === back) close(); };
  document.body.append(back);
  open = back;
  fill();
  input.focus();
}
