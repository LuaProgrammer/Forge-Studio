// Commands bar (Inkscape's): a row of command buttons above the tool controls, so the top bar is two rows tall.
// Arrange it freely: drag a button sideways to move it, drag it off the bar to remove it; right-click for Customize…
// (any command in the app), a separator, Reset or Hide.
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';
import { PREFS, setPrefs } from './prefs';
import { commandChooser } from './cmdchooser';
import { contextMenu } from './ctxmenu';

export const COMMANDS_DEFAULT = ['file.new', 'file.open', 'file.save', 'file.import', 'file.export', '|', 'edit.undo', 'edit.redo', '|', 'edit.copy', 'edit.cut', 'edit.paste', '|',
  'view.zoomSelection', 'view.zoomDrawing', 'view.zoomPage', '|', 'edit.duplicate', 'edit.clone', 'edit.unlinkClone', '|', 'object.group', 'object.ungroup', '|',
  'panel.fillStroke', 'panel.layers', 'panel.symbols', 'panel.effects', 'edit.find', '|', 'transform.scaleCorners', 'transform.scaleStroke', '|', 'file.docProps', 'file.prefs'];

export class CommandBar {
  readonly el = h('div', { class: 'cmdbar' });
  onHide: () => void = () => {};
  constructor(private keys: Keymap, private icons: Record<string, IconName>) {
    // A customized bar from before the transform toggles gets them once, before Document Properties.
    const saved = PREFS.commandBar;
    if (saved && !PREFS.cmdScaleToggles && !saved.includes('transform.scaleStroke')) {
      const at = saved.indexOf('file.docProps'), add = ['|', 'transform.scaleCorners', 'transform.scaleStroke'];
      setPrefs({ commandBar: at >= 0 ? [...saved.slice(0, at), ...add.slice(1), '|', ...saved.slice(at)] : [...saved, ...add], cmdScaleToggles: true });
    }
    this.el.oncontextmenu = (e) => { if (e.target === this.el) { e.preventDefault(); this.menu(e.clientX, e.clientY); } };
    this.render();
  }
  private items(): string[] { return (PREFS.commandBar ?? COMMANDS_DEFAULT).filter((id) => id === '|' || this.keys.actions.has(id)); }
  private save(ids: string[]) { setPrefs({ commandBar: ids.filter((x, i, a) => !(x === '|' && (i === 0 || a[i - 1] === '|'))) }); this.render(); }

  private menu(x: number, y: number, at?: number) {
    const ids = this.items();
    contextMenu(x, y, [
      ...(at !== undefined && ids[at] !== '|' ? [{ label: 'Remove from the bar', icon: 'close' as const, run: () => this.save(ids.filter((_, i) => i !== at)) }] : []),
      ...(at !== undefined && ids[at] === '|' ? [{ label: 'Remove separator', icon: 'close' as const, run: () => this.save(ids.filter((_, i) => i !== at)) }] : []),
      { label: 'Customize…', icon: 'settings', run: () => commandChooser('Commands Bar', this.keys, this.icons, ids.filter((x) => x !== '|'), (sel) => {
        // Keep the current order and separators; new ones go at the end.
        const keep = ids.filter((x) => x === '|' || sel.includes(x));
        this.save([...keep, ...sel.filter((x) => !keep.includes(x))]);
      }) },
      { label: 'Add separator', icon: 'plus', run: () => this.save(at !== undefined ? [...ids.slice(0, at + 1), '|', ...ids.slice(at + 1)] : [...ids, '|']) },
      { label: 'Reset', run: () => { setPrefs({ commandBar: undefined }); this.render(); } }, null,
      { label: 'Hide Commands Bar', icon: 'eyeOff', run: () => this.onHide() },
    ]);
  }

  /** Drag a button: sideways moves it, off the bar (more than 40 px away) removes it. A plain click runs it. */
  private drag(e: PointerEvent, i: number, el: HTMLElement) {
    if (e.button !== 0) return;
    const x0 = e.clientX, y0 = e.clientY;
    let moving = false;
    el.setPointerCapture(e.pointerId);
    const slot = (x: number) => { const kids = [...this.el.children] as HTMLElement[]; return kids.filter((k) => { const r = k.getBoundingClientRect(); return r.left + r.width / 2 < x; }).length; };
    el.onpointermove = (ev) => {
      if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      moving = true;
      el.classList.add('lifted');
      el.style.transform = `translate(${ev.clientX - x0}px, ${ev.clientY - y0}px)`;
      const r = this.el.getBoundingClientRect();
      el.classList.toggle('away', ev.clientY < r.top - 40 || ev.clientY > r.bottom + 40);
    };
    el.onpointerup = (ev) => {
      el.onpointermove = el.onpointerup = null;
      el.classList.remove('lifted', 'away'); el.style.transform = '';
      const ids = this.items();
      if (!moving) { if (ids[i] !== '|') { this.keys.run(ids[i]); this.refresh(); } return; }
      const r = this.el.getBoundingClientRect();
      if (ev.clientY < r.top - 40 || ev.clientY > r.bottom + 40) { this.save(ids.filter((_, k) => k !== i)); return; }
      let to = slot(ev.clientX);
      const [x] = ids.splice(i, 1);
      if (to > i) to--;
      ids.splice(to, 0, x);
      this.save(ids);
    };
  }

  render() {
    const ids = this.items();
    this.el.replaceChildren(...ids.map((id, i) => {
      if (id === '|') { const sep = h('i', { class: 'cmd-sep' }); sep.onpointerdown = (e) => this.drag(e, i, sep); sep.oncontextmenu = (e) => { e.preventDefault(); this.menu(e.clientX, e.clientY, i); }; return sep; }
      const a = this.keys.actions.get(id)!, k = this.keys.label(id);
      const b = h('button', { class: 'cmd-btn', title: `${a.label.replace(/…$/, '')}${k ? ` (${k})` : ''}` }, svgIcon(ICONS[this.icons[id] ?? 'select'], 16));
      if (a.checked) b.classList.add('toggle');
      b.onpointerdown = (e) => this.drag(e, i, b);
      b.oncontextmenu = (e) => { e.preventDefault(); this.menu(e.clientX, e.clientY, i); };
      (b as HTMLElement & { _act?: typeof a })._act = a;
      return b;
    }));
    this.refresh();
  }
  /** Grey out what can't run right now. */
  refresh() {
    this.el.querySelectorAll<HTMLElement & { _act?: { enabled?: () => boolean; checked?: () => boolean } }>('.cmd-btn').forEach((b) => {
      b.classList.toggle('disabled', !!b._act?.enabled && !b._act.enabled());
      // Toggles (Scale stroke width, Scale rounded corners…) show pressed while on.
      if (b._act?.checked) { const on = b._act.checked(); b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }
    });
  }
}
