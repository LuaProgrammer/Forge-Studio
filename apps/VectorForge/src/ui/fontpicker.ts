// Font field: the app's Dropdown (type to filter and autofill, ↑/↓, Enter), filled with every installed font. The
// list shows each font in its own face; the box itself stays in the interface font, like every other field. Fonts
// are read from the computer at every launch (the saved list shows meanwhile); the button beside the box, and the
// last entry, read them again by hand.
import { onFontsChanged, reloadFonts, systemFonts, type FontFamily } from '../io/fonts';
import { h, svgIcon, toast } from './dom';
import { ICONS } from './icons';
import { Dropdown, type DropOption } from '@forge/controls/dropdown';

const primary = (css: string) => css.split(',')[0].trim().replace(/^["']|["']$/g, '');
const RESCAN = '\u0000rescan';
const SYSTEM = 'system-ui';
/** The CSS for a picked family. System UI is a generic family, so it stays unquoted (quoted, it is not found). */
export const fontCss = (family: string) => family === SYSTEM ? 'system-ui, sans-serif' : `"${family}", sans-serif`;

/** A font family box. `get` / `set` use the bare family name's CSS (`"Name", sans-serif` is fine). */
export function fontField(get: () => string, set: (family: string) => void, o: { title?: string; width?: number } = {}) {
  let all: FontFamily[] = [];
  const dd = new Dropdown({ title: o.title ?? 'Font (type to search)', width: o.width, cls: 'font-dd', listCls: 'font-list', listWidth: 240,
    onChange: (v) => {
      if (v === RESCAN) { dd.value = primary(get()); btn.click(); return; }
      set(v);
    } });
  const fill = () => {
    const cur = primary(get());
    const fams = all.map((f) => f.family).filter((f) => f !== SYSTEM);
    // System UI (the default for new text) first, then every installed font.
    const opts: DropOption[] = [{ value: SYSTEM, label: 'System UI', font: fontCss(SYSTEM) },
      ...fams.map((f) => ({ value: f, label: f, font: fontCss(f) }))];
    // A font the document uses but this computer doesn't have still shows (and stays picked).
    if (cur && cur !== SYSTEM && !fams.includes(cur)) opts.unshift({ value: cur, label: cur, note: 'missing', font: fontCss(cur) });
    opts.push({ value: RESCAN, label: 'Read installed fonts again', icon: 'redo' });
    dd.setOptions(opts);
    dd.value = cur;
  };
  const load = (refresh: boolean) => systemFonts(refresh).then((f) => { all = f; fill(); });
  fill();
  void load(false);
  // A rescan elsewhere (at launch, another font box's button) shows here too; the listener goes when the box leaves the page.
  const off = onFontsChanged((f) => { if (!dd.el.isConnected) { off(); return; } all = f; fill(); });
  const btn = h('button', { class: 'icon-btn small font-reload', type: 'button', title: 'Reload fonts — read the installed fonts again (after installing one)' }, svgIcon(ICONS.reload, 13));
  btn.onclick = () => {
    btn.disabled = true; btn.classList.add('busy');
    void reloadFonts().then(({ fonts, added }) => {
      all = fonts; fill();
      toast(added.length ? `${added.length} new font${added.length > 1 ? 's' : ''}: ${added.slice(0, 3).join(', ')}${added.length > 3 ? '…' : ''}` : `Fonts reloaded (${fonts.length} families, nothing new)`, 'ok');
    }).finally(() => { btn.disabled = false; btn.classList.remove('busy'); });
  };
  return {
    el: h('div', { class: 'font-field' }, dd.el, btn), dropdown: dd,
    /** Show the current font again (after the selection changed). */
    sync: () => { const cur = primary(get()); if (!Array.from(dd.select.options).some((x) => x.value === cur)) fill(); else dd.value = cur; },
  };
}
