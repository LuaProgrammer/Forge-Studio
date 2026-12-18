// The font box (VectorForge's): the app's Dropdown, type to search, each name drawn in its own face. System UI first,
// then the preset and installed fonts. The button beside it (and the last entries) read the installed fonts again.
import { cssFont, primaryFamily } from '@forge/motion/core/css-font';
import { h } from '@forge/motion/core/util';
import { FontList, SYSTEM_UI } from '../../io/fonts';
import { icon } from '../icons';
import { promptBox } from './dialog';
import { Dropdown, type DropOption } from '@forge/controls/dropdown';
import { toast } from './toast';

const RESCAN = '\u0000rescan', TYPE = '\u0000type', MIXED = '\u0000mixed';
const valueOf = (css: string) => { const f = primaryFamily(css); return f.toLowerCase() === 'system-ui' ? 'system-ui' : f; };
const cssOf = (family: string) => family === 'system-ui' ? SYSTEM_UI : family;

export interface FontFieldOptions {
  /** The layer's font (a CSS family list), or null when several layers differ. */
  get: () => string | null;
  set: (font: string) => void;
  width?: number;
  title?: string;
}

export function fontField(o: FontFieldOptions) {
  const current = () => { const c = o.get(); return c == null ? MIXED : valueOf(c); };
  const dd = new Dropdown({
    title: o.title ?? 'Font (type to search)', width: o.width, cls: 'font-dd', listCls: 'font-list', listWidth: 240,
    onChange: (v) => {
      if (v === RESCAN) { dd.value = current(); btn.click(); return; }
      if (v === TYPE) { dd.value = current(); void promptBox('Font', 'Family name', o.get() ? primaryFamily(o.get()!) : '').then((n) => { if (n?.trim()) { o.set(n.trim()); fill(); } }); return; }
      if (v !== MIXED) o.set(cssOf(v));
    },
  });
  const fill = () => {
    const cur = current(), fams = FontList.all();
    const opts: DropOption[] = [{ value: 'system-ui', label: 'System UI', font: SYSTEM_UI }, { value: '-', label: '', sep: true },
      ...fams.map((f) => ({ value: f, label: f, font: cssFont(f) }))];
    if (cur === MIXED) opts.unshift({ value: MIXED, label: '— mixed —' });
    // A font the project uses but this list doesn't have still shows (and stays picked).
    else if (cur !== 'system-ui' && !fams.includes(cur)) opts.unshift({ value: cur, label: cur, note: FontList.families ? 'missing' : undefined, font: cssFont(cur) });
    opts.push({ value: '--', label: '', sep: true }, { value: RESCAN, label: 'Read installed fonts again', icon: 'reload' }, { value: TYPE, label: 'Type a font name…' });
    dd.setOptions(opts);
    dd.value = cur;
  };
  const btn = h('button', { class: 'cb-act font-reload', type: 'button', title: 'Reload fonts: read the installed fonts again (after installing one)', 'aria-label': 'Reload fonts', html: icon('reload', 13) }) as HTMLButtonElement;
  btn.onclick = () => {
    btn.disabled = true; btn.classList.add('busy');
    void FontList.reload().then((r) => {
      fill();
      toast(!r ? 'The installed fonts can’t be read here' : r.added.length ? `${r.added.length} new font${r.added.length > 1 ? 's' : ''}: ${r.added.slice(0, 3).join(', ')}${r.added.length > 3 ? '…' : ''}` : `Fonts read (${r.count} families, nothing new)`);
    }).finally(() => { btn.disabled = false; btn.classList.remove('busy'); });
  };
  fill();
  const el = h('div', { class: 'font-field' }, dd.el, btn) as HTMLElement;
  // A scan elsewhere (at launch, another font box's button) shows here too, until this box leaves the page.
  const off = FontList.onChange(() => { if (!el.isConnected) off(); else fill(); });
  return {
    el,
    /** Show the current font again (after the selection or the layer changed). */
    sync() { const cur = current(); if (Array.from(dd.select.options).some((x) => x.value === cur)) dd.value = cur; else fill(); },
  };
}
