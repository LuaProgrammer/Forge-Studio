// Commands bar (Inkscape's): a row of command buttons above the tool controls, so the top bar is two rows tall.
// It is a row of equal blocks, each the size of a button: put any button in any block. Hovering an empty part of the
// bar shows its blocks; dragging a button shows where it will land — the side of the button it goes beside, or the
// empty block it goes into — so buttons can be spaced out (empty blocks stay empty). Drag a button off the bar to
// remove it; right-click for Customize… (any command, pinned live as you tick them), a separator, Reset or Hide.
// The snapping controls (magnet and options) are an item like any other: they start at the far right end of the bar
// (the last item sits against the right edge), can be dragged anywhere, and are gone when taken off the bar.
// The block / side highlights show only while a button is being dragged.
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';
import { PREFS, setPrefs } from './prefs';
import { commandChooser } from './cmdchooser';
import { contextMenu } from './ctxmenu';

/** An empty block. */
const GAP = '_';
/** The snapping controls (against the right edge while they are the last item). */
const SNAP = 'view.snapControls';
/** Block width (the buttons' width plus the gap between them). */
const BLOCK = 29;

export const COMMANDS_DEFAULT = ['file.new', 'file.open', 'file.save', 'file.import', 'file.export', '|', 'edit.undo', 'edit.redo', '|', 'edit.copy', 'edit.cut', 'edit.paste', '|',
  'view.zoomSelection', 'view.zoomDrawing', 'view.zoomPage', '|', 'edit.duplicate', 'edit.clone', 'edit.unlinkClone', '|', 'object.group', 'object.ungroup', '|',
  'panel.fillStroke', 'panel.layers', 'panel.symbols', 'panel.effects', 'edit.find', '|', 'transform.scaleCorners', 'transform.scaleStroke', '|', 'file.docProps', 'file.prefs', SNAP];

type Target = { kind: 'side'; idx: number; after: boolean; el: HTMLElement } | { kind: 'gap'; idx: number; el: HTMLElement } | { kind: 'end'; blocks: number } | { kind: 'away' };

export class CommandBar {
  readonly el = h('div', { class: 'cmdbar' });
  onHide: () => void = () => {};
  /** Items that are a control of their own (made by whoever owns it), by command id. */
  readonly special: Record<string, () => HTMLElement> = {};
  /** The bar's items changed (the control bar shows the snapping controls when this bar doesn't). */
  onChange: () => void = () => {};
  /** The row of blocks. */
  private row = h('div', { class: 'cmd-row' });
  /** A block-sized highlight (an empty block under the pointer, or where a dragged button lands). */
  private slot = h('i', { class: 'cmd-slot', hidden: true });
  /** The side of a button a dragged one will go beside. */
  private side = h('i', { class: 'cmd-side', hidden: true });
  constructor(private keys: Keymap, private icons: Record<string, IconName>) {
    // A customized bar from before the transform toggles gets them once, before Document Properties.
    const saved = PREFS.commandBar;
    if (saved && !PREFS.cmdScaleToggles && !saved.includes('transform.scaleStroke')) {
      const at = saved.indexOf('file.docProps'), add = ['|', 'transform.scaleCorners', 'transform.scaleStroke'];
      setPrefs({ commandBar: at >= 0 ? [...saved.slice(0, at), ...add.slice(1), '|', ...saved.slice(at)] : [...saved, ...add], cmdScaleToggles: true });
    }
    // The snapping controls moved here (once, for a bar arranged before).
    const now = PREFS.commandBar;
    if (now && !PREFS.cmdSnap && !now.includes(SNAP)) setPrefs({ commandBar: [...now, SNAP], cmdSnap: true });
    this.el.append(this.row, this.slot, this.side);
    this.el.oncontextmenu = (e) => { if (e.target === this.el || e.target === this.row || (e.target as HTMLElement).classList.contains('cmd-gap')) { e.preventDefault(); this.menu(e.clientX, e.clientY); } };
    this.render();
  }
  items(): string[] { return (PREFS.commandBar ?? COMMANDS_DEFAULT).filter((id) => id === '|' || id === GAP || this.keys.actions.has(id)); }
  private flow(): string[] { return this.items(); }
  /** The bar shows this command (the snapping controls, for one). */
  has(id: string) { return !this.el.closest('[hidden]') && this.items().includes(id); }
  /** Save the row: no doubled separators, no empty blocks at the end (or just before the snapping controls when they end the row). */
  private save(flow: string[]) {
    const ids = flow.filter((x, i, a) => !(x === '|' && (i === 0 || a[i - 1] === '|')));
    const trim = () => { while (ids.length && ids[ids.length - 1] === GAP) ids.pop(); };
    trim();
    if (ids[ids.length - 1] === SNAP) { ids.pop(); trim(); ids.push(SNAP); }
    setPrefs({ commandBar: ids });
    this.render(); this.onChange();
  }
  /** Put the snapping controls on the bar (at the far right), or take them off. */
  setSnap(on: boolean) {
    const flow = this.flow().filter((x) => x !== SNAP);
    this.save(on ? [...flow, SNAP] : flow);
  }

  private menu(x: number, y: number, at?: number) {
    const flow = this.flow(), ids = this.items();
    contextMenu(x, y, [
      ...(at !== undefined && flow[at] !== '|' && flow[at] !== GAP ? [{ label: flow[at] === SNAP ? 'Remove snapping controls' : 'Remove from the bar', icon: 'close' as const, run: () => { const f = [...flow]; f[at] = GAP; this.save(f); } }] : []),
      ...(at !== undefined && flow[at] === '|' ? [{ label: 'Remove separator', icon: 'close' as const, run: () => this.save(flow.filter((_, i) => i !== at)) }] : []),
      { label: 'Customize…', icon: 'settings', run: () => commandChooser('Commands Bar', this.keys, this.icons, ids.filter((x) => x !== '|' && x !== GAP), (sel) => {
        // Keep the current places, separators and empty blocks; new ones go at the end.
        const keep = flow.filter((x) => x === '|' || x === GAP || sel.includes(x));
        this.save([...keep, ...sel.filter((x) => !keep.includes(x))]);
      }, false, true) },
      { label: 'Add separator', icon: 'plus', run: () => this.save(at !== undefined ? [...flow.slice(0, at + 1), '|', ...flow.slice(at + 1)] : [...flow, '|']) },
      ...(!ids.includes(SNAP) ? [{ label: 'Show snapping controls', icon: 'magnet' as const, run: () => this.setSnap(true) }] : []),
      { label: 'Reset', run: () => { setPrefs({ commandBar: undefined }); this.render(); this.onChange(); } }, null,
      { label: 'Hide Commands Bar', icon: 'eyeOff', run: () => this.onHide() },
    ]);
  }

  // ───── where things land ─────
  private rowItems() { return [...this.row.children] as HTMLElement[]; }
  /** What is under (x, y): the side of a button, an empty block, the empty bar after the last item, or off the bar. */
  /** Where each row item sits (taken when a drag starts: the dragged one moves with the pointer). */
  private rects: Map<HTMLElement, DOMRect> | null = null;
  private rectOf(k: HTMLElement) { return this.rects?.get(k) ?? k.getBoundingClientRect(); }
  private targetAt(x: number, y: number, dragged: HTMLElement | null): Target {
    const bar = this.el.getBoundingClientRect();
    if (y < bar.top - 40 || y > bar.bottom + 40) return { kind: 'away' };
    const kids = this.rowItems();
    for (const k of kids) {
      const r = this.rectOf(k);
      if (x < r.left || x >= r.right) continue;
      const idx = Number(k.dataset.idx);
      if (k.classList.contains('cmd-gap')) return { kind: 'gap', idx, el: k };
      if (k === dragged) return { kind: 'gap', idx, el: k };
      return { kind: 'side', idx, after: x > r.left + r.width / 2, el: k };
    }
    // The empty bar after the last item (the snapping controls, pinned to the right edge, don't count).
    const body = kids.filter((k) => !k.classList.contains('pinned')), pin = kids.find((k) => k.classList.contains('pinned'));
    const start = body.length ? this.rectOf(body[body.length - 1]).right : this.row.getBoundingClientRect().left;
    const stop = pin ? this.rectOf(pin).left : this.row.getBoundingClientRect().right;
    if (x < start || x >= stop) return dragged ? { kind: 'end', blocks: 0 } : { kind: 'away' };
    return { kind: 'end', blocks: Math.floor((x - start) / BLOCK) };
  }
  private hideMarks() { this.slot.hidden = true; this.side.hidden = true; }
  /** Show a target (while dragging): a block highlight, or a bar along the side of a button. */
  private showTarget(t: Target) {
    this.hideMarks();
    const bar = this.el.getBoundingClientRect(), ox = -bar.left + this.el.scrollLeft;
    const block = (left: number, r: DOMRect) => { this.slot.style.left = `${left + ox}px`; this.slot.style.top = `${r.top - bar.top}px`; this.slot.style.width = `${BLOCK - 1}px`; this.slot.style.height = `${r.height}px`; this.slot.hidden = false; };
    if (t.kind === 'gap') block(this.rectOf(t.el).left, this.rectOf(t.el));
    else if (t.kind === 'end') {
      const kids = this.rowItems(), body = kids.filter((k) => !k.classList.contains('pinned'));
      const left = body.length ? this.rectOf(body[body.length - 1]).right : this.row.getBoundingClientRect().left;
      const ref = kids.find((k) => k.classList.contains('cmd-btn') && !k.classList.contains('lifted'));
      block(left + t.blocks * BLOCK, ref ? this.rectOf(ref) : this.row.getBoundingClientRect());
    } else if (t.kind === 'side') {
      const r = this.rectOf(t.el), ref = this.rowItems().find((k) => k.classList.contains('cmd-btn') && !k.classList.contains('lifted')), rr = ref ? this.rectOf(ref) : r;
      this.side.style.left = `${(t.after ? r.right - 3 : r.left) + ox}px`;
      this.side.style.top = `${rr.top - bar.top}px`; this.side.style.height = `${rr.height}px`; // always a button's height
      this.side.hidden = false;
    }
  }

  /**
   * Drag an item. Nothing is captured until the pointer has moved, so a click still runs the button (and the buttons
   * inside a control still work). The place it leaves becomes an empty block, so the other buttons stay put.
   */
  private drag(e: PointerEvent, i: number, el: HTMLElement, special = false) {
    if (e.button !== 0) return;
    const x0 = e.clientX, y0 = e.clientY;
    let moving = false, target: Target = { kind: 'away' };
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (!moving) { moving = true; this.rects = new Map(this.rowItems().map((k) => [k, k.getBoundingClientRect()])); el.classList.add('lifted'); }
      el.style.transform = `translate(${ev.clientX - x0}px, ${ev.clientY - y0}px)`;
      target = this.targetAt(ev.clientX, ev.clientY, el);
      el.classList.toggle('away', target.kind === 'away');
      this.showTarget(target);
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true);
      el.classList.remove('lifted', 'away'); el.style.transform = '';
      this.rects = null; this.hideMarks();
      const flow = this.flow();
      if (!moving) { if (!special && flow[i] !== '|') { this.keys.run(flow[i]); this.refresh(); } return; }
      // A drag isn't a click on whatever is under the pointer when it ends.
      const eat = (ce: Event) => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, true), 0);
      const item = flow[i];
      if (target.kind === 'away') { const f = [...flow]; f[i] = item === '|' ? '' : GAP; this.save(f.filter((x) => x !== '')); return; }
      if (target.kind === 'gap' && target.idx === i) return;
      const f = [...flow];
      f[i] = GAP; // its old place stays empty
      if (target.kind === 'gap') f[target.idx] = item;
      else if (target.kind === 'side') {
        const at = target.idx + (target.after ? 1 : 0);
        // Beside a button: into the empty block there if there is one, else the rest moves along.
        if (f[at] === GAP) f[at] = item; else f.splice(at, 0, item);
      } else {
        // Into the empty bar: empty blocks, then the button, before the snapping controls when they end the row.
        const pin = flow[flow.length - 1] === SNAP && i !== flow.length - 1 ? f.pop() : undefined, n = f.length;
        while (f.length < n + target.blocks) f.push(GAP);
        f.push(item);
        if (pin) f.push(pin);
      }
      this.save(f);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  render() {
    const flow = this.flow();
    this.row.replaceChildren(...flow.map((id, i) => {
      let el: HTMLElement;
      if (id === GAP) el = h('i', { class: 'cmd-gap' });
      else if (id === '|') { el = h('i', { class: 'cmd-sep' }); el.onpointerdown = (e) => this.drag(e, i, el); }
      else if (this.special[id]) { el = h('div', { class: 'cmd-special' }, this.special[id]()); el.onpointerdown = (e) => this.drag(e, i, el, true); }
      else {
        const a = this.keys.actions.get(id)!, k = this.keys.label(id);
        el = h('button', { class: 'cmd-btn', title: `${a.label.replace(/…$/, '')}${k ? ` (${k})` : ''}` }, svgIcon(ICONS[this.icons[id] ?? 'select'], 16));
        if (a.checked) el.classList.add('toggle');
        el.onpointerdown = (e) => this.drag(e, i, el);
        (el as HTMLElement & { _act?: typeof a })._act = a;
      }
      el.dataset.idx = String(i);
      if (id === SNAP && i === flow.length - 1) el.classList.add('pinned');
      el.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); if (id === GAP) this.menu(e.clientX, e.clientY); else this.menu(e.clientX, e.clientY, i); };
      return el;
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
