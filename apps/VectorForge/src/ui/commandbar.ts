// Commands bar (Inkscape's): a row of command buttons above the tool controls, so the top bar is two rows tall.
// Arrange it freely: drag a button sideways to move it (a line shows where it will land), drag it off the bar to
// remove it; right-click for Customize… (any command in the app, pinned live as you tick them), a separator, Reset or
// Hide. Some items are whole controls rather than one button: the snapping magnet with its options sits here
// (`view.snapControls`), to save room on the tool controls bar.
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';
import { PREFS, setPrefs } from './prefs';
import { commandChooser } from './cmdchooser';
import { contextMenu } from './ctxmenu';

export const COMMANDS_DEFAULT = ['file.new', 'file.open', 'file.save', 'file.import', 'file.export', '|', 'edit.undo', 'edit.redo', '|', 'edit.copy', 'edit.cut', 'edit.paste', '|',
  'view.zoomSelection', 'view.zoomDrawing', 'view.zoomPage', '|', 'edit.duplicate', 'edit.clone', 'edit.unlinkClone', '|', 'object.group', 'object.ungroup', '|',
  'panel.fillStroke', 'panel.layers', 'panel.symbols', 'panel.effects', 'edit.find', '|', 'transform.scaleCorners', 'transform.scaleStroke', '|', 'file.docProps', 'file.prefs', '|', 'view.snapControls'];

export class CommandBar {
  readonly el = h('div', { class: 'cmdbar' });
  onHide: () => void = () => {};
  /** Items that are a control of their own (made by whoever owns it), by command id. */
  readonly special: Record<string, () => HTMLElement> = {};
  /** The bar's items changed (the control bar shows the snapping controls when this bar doesn't). */
  onChange: () => void = () => {};
  /** Where a dragged item would land: a line between the buttons. */
  private dropLine = h('i', { class: 'cmd-drop', hidden: true });
  constructor(private keys: Keymap, private icons: Record<string, IconName>) {
    // A customized bar from before the transform toggles gets them once, before Document Properties.
    const saved = PREFS.commandBar;
    if (saved && !PREFS.cmdScaleToggles && !saved.includes('transform.scaleStroke')) {
      const at = saved.indexOf('file.docProps'), add = ['|', 'transform.scaleCorners', 'transform.scaleStroke'];
      setPrefs({ commandBar: at >= 0 ? [...saved.slice(0, at), ...add.slice(1), '|', ...saved.slice(at)] : [...saved, ...add], cmdScaleToggles: true });
    }
    // The snapping controls moved here (once, for a bar arranged before): at the end.
    const now = PREFS.commandBar;
    if (now && !PREFS.cmdSnap && !now.includes('view.snapControls')) setPrefs({ commandBar: [...now, '|', 'view.snapControls'], cmdSnap: true });
    this.el.oncontextmenu = (e) => { if (e.target === this.el) { e.preventDefault(); this.menu(e.clientX, e.clientY); } };
    this.render();
  }
  items(): string[] { return (PREFS.commandBar ?? COMMANDS_DEFAULT).filter((id) => id === '|' || this.keys.actions.has(id)); }
  /** The bar shows this command (the snapping controls, for one). */
  has(id: string) { return !this.el.closest('[hidden]') && this.items().includes(id); }
  private save(ids: string[]) { setPrefs({ commandBar: ids.filter((x, i, a) => !(x === '|' && (i === 0 || a[i - 1] === '|'))) }); this.render(); this.onChange(); }

  private menu(x: number, y: number, at?: number) {
    const ids = this.items();
    contextMenu(x, y, [
      ...(at !== undefined && ids[at] !== '|' ? [{ label: 'Remove from the bar', icon: 'close' as const, run: () => this.save(ids.filter((_, i) => i !== at)) }] : []),
      ...(at !== undefined && ids[at] === '|' ? [{ label: 'Remove separator', icon: 'close' as const, run: () => this.save(ids.filter((_, i) => i !== at)) }] : []),
      { label: 'Customize…', icon: 'settings', run: () => commandChooser('Commands Bar', this.keys, this.icons, ids.filter((x) => x !== '|'), (sel) => {
        // Keep the current order and separators; new ones go at the end.
        const keep = ids.filter((x) => x === '|' || sel.includes(x));
        this.save([...keep, ...sel.filter((x) => !keep.includes(x))]);
      }, false, true) },
      { label: 'Add separator', icon: 'plus', run: () => this.save(at !== undefined ? [...ids.slice(0, at + 1), '|', ...ids.slice(at + 1)] : [...ids, '|']) },
      { label: 'Reset', run: () => { setPrefs({ commandBar: undefined }); this.render(); this.onChange(); } }, null,
      { label: 'Hide Commands Bar', icon: 'eyeOff', run: () => this.onHide() },
    ]);
  }

  /**
   * Drag an item: sideways moves it (a line marks the gap it will drop into), off the bar (more than 40 px away)
   * removes it. A plain click runs it (a control of its own gets the click itself). Nothing is captured until the
   * pointer has moved, so the buttons inside a control still work.
   */
  private drag(e: PointerEvent, i: number, el: HTMLElement, special = false) {
    if (e.button !== 0) return;
    const x0 = e.clientX, y0 = e.clientY;
    let moving = false;
    const kids = () => [...this.el.children].filter((k) => k !== this.dropLine) as HTMLElement[];
    const slot = (x: number) => kids().filter((k) => { const r = k.getBoundingClientRect(); return r.left + r.width / 2 < x; }).length;
    const away = (y: number) => { const r = this.el.getBoundingClientRect(); return y < r.top - 40 || y > r.bottom + 40; };
    const showLine = (x: number, y: number) => {
      if (away(y)) { this.dropLine.hidden = true; return; }
      const list = kids(), at = slot(x), bar = this.el.getBoundingClientRect();
      // Between the item before and the one after the gap (the dragged one itself is skipped).
      const before = list.slice(0, at).filter((k) => k !== el).pop(), after = list.slice(at).find((k) => k !== el);
      const lx = before && after ? (before.getBoundingClientRect().right + after.getBoundingClientRect().left) / 2 : before ? before.getBoundingClientRect().right + 1 : after ? after.getBoundingClientRect().left - 1 : bar.left + 4;
      this.dropLine.style.left = `${lx - bar.left + this.el.scrollLeft - 1}px`;
      this.dropLine.hidden = false;
    };
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (!moving) { moving = true; el.classList.add('lifted'); this.el.append(this.dropLine); }
      el.style.transform = `translate(${ev.clientX - x0}px, ${ev.clientY - y0}px)`;
      el.classList.toggle('away', away(ev.clientY));
      showLine(ev.clientX, ev.clientY);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true);
      el.classList.remove('lifted', 'away'); el.style.transform = '';
      this.dropLine.hidden = true; this.dropLine.remove();
      const ids = this.items();
      if (!moving) { if (!special && ids[i] !== '|') { this.keys.run(ids[i]); this.refresh(); } return; }
      // A drag isn't a click on whatever is under the pointer when it ends.
      const eat = (ce: Event) => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, true), 0);
      if (away(ev.clientY)) { this.save(ids.filter((_, k) => k !== i)); return; }
      let to = slot(ev.clientX);
      const [x] = ids.splice(i, 1);
      if (to > i) to--;
      ids.splice(to, 0, x);
      this.save(ids);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  render() {
    const ids = this.items();
    this.el.replaceChildren(...ids.map((id, i) => {
      if (id === '|') { const sep = h('i', { class: 'cmd-sep' }); sep.onpointerdown = (e) => this.drag(e, i, sep); sep.oncontextmenu = (e) => { e.preventDefault(); this.menu(e.clientX, e.clientY, i); }; return sep; }
      if (this.special[id]) {
        const w = h('div', { class: 'cmd-special', title: '' }, this.special[id]());
        w.dataset.id = id;
        w.onpointerdown = (e) => this.drag(e, i, w, true);
        w.oncontextmenu = (e) => { e.preventDefault(); this.menu(e.clientX, e.clientY, i); };
        return w;
      }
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
