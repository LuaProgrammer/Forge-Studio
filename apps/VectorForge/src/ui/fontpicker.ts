// Font field: the app's Dropdown (type to filter and autofill, ↑/↓, Enter), filled with every installed font. The
// list shows each font in its own face; the box itself stays in the interface font, like every other field. Fonts
// are read from the computer the first time (the last entry reads them again).
import { systemFonts, type FontFamily } from '../io/fonts';
import { Dropdown, type DropOption } from './components/dropdown';

const primary = (css: string) => css.split(',')[0].trim().replace(/^["']|["']$/g, '');
const RESCAN = '\u0000rescan';

/** A font family box. `get` / `set` use the bare family name's CSS (`"Name", sans-serif` is fine). */
export function fontField(get: () => string, set: (family: string) => void, o: { title?: string; width?: number } = {}) {
  let all: FontFamily[] = [];
  const dd = new Dropdown({ title: o.title ?? 'Font (type to search)', width: o.width, cls: 'font-dd', listCls: 'font-list', listWidth: 240,
    onChange: (v) => {
      if (v === RESCAN) { dd.value = primary(get()); void load(true); return; }
      set(v);
    } });
  const fill = () => {
    const cur = primary(get());
    const fams = all.map((f) => f.family);
    const opts: DropOption[] = fams.map((f) => ({ value: f, label: f, font: `"${f}", sans-serif` }));
    // A font the document uses but this computer doesn't have still shows (and stays picked).
    if (cur && !fams.includes(cur)) opts.unshift({ value: cur, label: cur, note: 'missing', font: `"${cur}", sans-serif` });
    opts.push({ value: RESCAN, label: 'Read installed fonts again', icon: 'redo' });
    dd.setOptions(opts);
    dd.value = cur;
  };
  const load = (refresh: boolean) => systemFonts(refresh).then((f) => { all = f; fill(); });
  fill();
  void load(false);
  return {
    el: dd.el, dropdown: dd,
    /** Show the current font again (after the selection changed). */
    sync: () => { const cur = primary(get()); if (!Array.from(dd.select.options).some((x) => x.value === cur)) fill(); else dd.value = cur; },
  };
}
