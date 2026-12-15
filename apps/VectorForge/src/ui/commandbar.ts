// Commands bar (Inkscape's): a row of command buttons above the tool controls, so the top bar is two rows tall.
// Buttons only move while the Customize window (right-click › Customize…) is open; closing it ends editing, so a
// click never nudges one by accident. While editing, the bar is a row of equal blocks, each the size of a button:
// dragging a button shows where it will land — the side of the button it goes beside, or the empty block it goes
// into — so buttons can be spaced out (empty blocks stay empty). Drag a button off the bar to remove it; right-click
// for Customize… (any command, pinned live as you tick them), a separator, Reset or Hide. The right end has padding
// as wide as the grip on the left, so the last item never touches the edge.
// A spring (the stretchy empty part of the bar) keeps whatever comes after it against the right edge: by default the
// snapping controls (magnet and options). They are an item like any other: drop them anywhere, at any block of the
// empty bar, or on its last block to put them back against the right edge; taken off the bar, they are gone.
// Everything is measured in the bar's own layout pixels (offsetLeft), so it lines up at any interface scale.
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
/** The spring: the stretchy empty part of the bar; whatever follows it sits against the right edge. */
const SPRING = '>';
/** Block width (the buttons' width plus the gap between them). */
const BLOCK = 29;

export const COMMANDS_DEFAULT = ['file.new', 'file.open', 'file.save', 'file.import', 'file.export', '|', 'edit.undo', 'edit.redo', '|', 'edit.copy', 'edit.cut', 'edit.paste', '|',
  'view.zoomSelection', 'view.zoomDrawing', 'view.zoomPage', '|', 'edit.duplicate', 'edit.clone', 'edit.unlinkClone', '|', 'object.group', 'object.ungroup', '|',
  'panel.fillStroke', 'panel.layers', 'panel.symbols', 'panel.effects', 'edit.find', '|', 'transform.scaleCorners', 'transform.scaleStroke', '|', 'file.docProps', 'file.prefs', SPRING, SNAP];

type Target = { kind: 'side'; idx: number; after: boolean; el: HTMLElement } | { kind: 'gap'; idx: number; el: HTMLElement } | { kind: 'end'; blocks: number; left: number } | { kind: 'right'; left: number; width: number } | { kind: 'away' };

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
    // A bar arranged before the spring: the snapping controls at its end stay against the right edge (once).
    const old = PREFS.commandBar;
    if (old && !PREFS.cmdSpring) setPrefs({ commandBar: !old.includes(SPRING) && old[old.length - 1] === SNAP ? [...old.slice(0, -1), SPRING, SNAP] : old, cmdSpring: true });
    this.el.append(this.row, this.slot);
    this.el.oncontextmenu = (e) => { const t = e.target as HTMLElement; if (t === this.el || t === this.row || t.classList.contains('cmd-gap') || t.classList.contains('cmd-spring')) { e.preventDefault(); this.menu(e.clientX, e.clientY); } };
    this.render();
  }
  items(): string[] {
    const ids = (PREFS.commandBar ?? COMMANDS_DEFAULT).filter((id) => id === '|' || id === GAP || id === SPRING || this.keys.actions.has(id));
    return ids.includes(SPRING) ? ids : [...ids, SPRING]; // there is always a spring (the empty bar), at the end at the latest
  }
  private flow(): string[] { return this.items(); }
  /** The bar shows this command (the snapping controls, for one). */
  has(id: string) { return !this.el.closest('[hidden]') && this.items().includes(id); }
  /** Save the row: no doubled separators, one spring (kept, even last), no empty blocks at the end or just before the spring. */
  private save(flow: string[]) {
    const ids = flow.filter((x, i, a) => !(x === '|' && (i === 0 || a[i - 1] === '|')) && !(x === SPRING && a.indexOf(SPRING) !== i));
    for (;;) {
      const last = ids[ids.length - 1], s = ids.indexOf(SPRING);
      if (last === GAP) ids.pop();
      else if (s > 0 && ids[s - 1] === GAP) ids.splice(s - 1, 1);
      else break;
    }
    setPrefs({ commandBar: ids });
    this.render(); this.onChange();
  }
  /** Put the snapping controls on the bar (against the right edge), or take them off. */
  setSnap(on: boolean) {
    const flow = this.flow().filter((x) => x !== SNAP);
    this.save(on ? [...flow, ...(flow.includes(SPRING) ? [] : [SPRING]), SNAP] : flow);
  }
  /** Before the spring (where new things go), or the end when there is none. */
  private beforeSpring(flow: string[], add: string[]) {
    const s = flow.indexOf(SPRING);
    return s < 0 ? [...flow, ...add] : [...flow.slice(0, s), ...add, ...flow.slice(s)];
  }

  // ───── arranging ─────
  /** Buttons can be dragged only while the Customize window is open. */
  private arranging = false;
  setArranging(on: boolean) {
    this.arranging = on;
    this.el.classList.toggle('arranging', on);
  }
  get isArranging() { return this.arranging; }

  private menu(x: number, y: number, at?: number) {
    const flow = this.flow(), ids = this.items();
    contextMenu(x, y, [
      ...(at !== undefined && flow[at] !== '|' && flow[at] !== GAP ? [{ label: flow[at] === SNAP ? 'Remove snapping controls' : 'Remove from the bar', icon: 'close' as const, run: () => { const f = [...flow]; f[at] = GAP; this.save(f); } }] : []),
      ...(at !== undefined && flow[at] === '|' ? [{ label: 'Remove separator', icon: 'close' as const, run: () => this.save(flow.filter((_, i) => i !== at)) }] : []),
      { label: 'Customize…', icon: 'settings', run: () => {
        this.setArranging(true);
        commandChooser('Commands Bar', this.keys, this.icons, ids.filter((x) => x !== '|' && x !== GAP && x !== SPRING), (sel) => {
          // Keep the current places (as arranged so far), separators and empty blocks; new ones go before the spring.
          const now = this.flow(), keep = now.filter((x) => x === '|' || x === GAP || x === SPRING || sel.includes(x));
          this.save(this.beforeSpring(keep, sel.filter((x) => !keep.includes(x))));
        }, false, true, () => this.setArranging(false));
      } },
      { label: 'Add separator', icon: 'plus', run: () => this.save(at !== undefined ? [...flow.slice(0, at + 1), '|', ...flow.slice(at + 1)] : this.beforeSpring(flow, ['|'])) },
      ...(!ids.includes(SNAP) ? [{ label: 'Show snapping controls', icon: 'magnet' as const, run: () => this.setSnap(true) }] : []),
      { label: 'Reset', run: () => { setPrefs({ commandBar: undefined }); this.render(); this.onChange(); } }, null,
      { label: 'Hide Commands Bar', icon: 'eyeOff', run: () => this.onHide() },
    ]);
  }

  // ───── where things land ─────
  // All in the bar's own layout pixels (offsetLeft / offsetTop, which the highlights' left / top also use), so an
  // interface scale (CSS zoom) can't shift a highlight away from the pointer.
  private rowItems() { return [...this.row.children] as HTMLElement[]; }
  /** Screen → bar layout pixels: how many layout pixels one screen pixel is (1 unless the interface is scaled). */
  private scale() { const r = this.el.getBoundingClientRect(); return r.width > 0 && this.el.offsetWidth > 0 ? this.el.offsetWidth / r.width : 1; }
  /** A pointer position in the bar's layout pixels (scrolled content included). */
  private local(x: number, y: number) {
    const r = this.el.getBoundingClientRect(), k = this.scale();
    return { x: (x - r.left) * k + this.el.scrollLeft, y: (y - r.top) * k };
  }
  /** What is under (x, y): the side of a button, an empty block, a block of the empty bar, its right end, or off the bar. */
  private targetAt(x: number, y: number, dragged: HTMLElement): Target {
    const p = this.local(x, y);
    if (p.y < -40 || p.y > this.el.offsetHeight + 40) return { kind: 'away' };
    const kids = this.rowItems(), spring = kids.find((k) => k.classList.contains('cmd-spring'));
    for (const k of kids) {
      if (k === spring) continue;
      const l = k.offsetLeft, w = k.offsetWidth;
      if (p.x < l || p.x >= l + w) continue;
      const idx = Number(k.dataset.idx);
      if (k.classList.contains('cmd-gap') || k === dragged) return { kind: 'gap', idx, el: k };
      return { kind: 'side', idx, after: p.x > l + w / 2, el: k };
    }
    const body = spring ? kids.slice(0, kids.indexOf(spring)) : kids;
    const start = body.length ? body[body.length - 1].offsetLeft + body[body.length - 1].offsetWidth : 0;
    const stop = spring ? spring.offsetLeft + spring.offsetWidth : Math.max(this.el.scrollWidth, this.el.offsetWidth);
    if (p.x < start) return kids.length ? { kind: 'side', idx: Number(kids[0].dataset.idx), after: false, el: kids[0] } : { kind: 'end', blocks: 0, left: 0 };
    // The end of the empty bar (as wide as what is dragged, at least a block) puts it against the right edge.
    const wide = Math.max(BLOCK, dragged.offsetWidth + 1);
    if (spring && p.x >= stop - wide) return { kind: 'right', left: stop - wide, width: wide };
    const blocks = Math.max(0, Math.floor((Math.min(p.x, stop - 1) - start) / BLOCK));
    return { kind: 'end', blocks, left: start + blocks * BLOCK };
  }
  private hideMarks() { this.slot.hidden = true; this.shift([], 0); }
  /** Slide these items along by `w` to make room (and every other one back to its place). */
  private shift(items: HTMLElement[], w: number) {
    const go = new Set(items), to = `${w}px 0px`;
    for (const k of this.rowItems()) { const v = go.has(k) ? to : ''; if (k.style.translate !== v) k.style.translate = v; }
  }
  /** A button's top and height (the highlights are always a button tall). */
  private rowBox() {
    const ref = this.rowItems().find((k) => k.classList.contains('cmd-btn') && !k.classList.contains('lifted'));
    return ref ? { top: ref.offsetTop, height: ref.offsetHeight } : { top: 2, height: 26 };
  }
  /** Show a target (while dragging): the block it would take, with the buttons after it moved along. */
  private showTarget(t: Target) {
    const box = this.rowBox(), kids = this.rowItems(), w = Math.max(BLOCK, (this.row.querySelector<HTMLElement>('.lifted')?.offsetWidth ?? BLOCK - 1) + 1);
    const block = (left: number, wide = BLOCK) => { Object.assign(this.slot.style, { left: `${left}px`, top: `${box.top}px`, width: `${wide - 1}px`, height: `${box.height}px` }); this.slot.hidden = false; };
    if (t.kind === 'side') {
      const at = t.idx + (t.after ? 1 : 0), next = kids.find((k) => Number(k.dataset.idx) === at), left = next ? next.offsetLeft : t.el.offsetLeft + t.el.offsetWidth;
      // An empty block there takes it; otherwise what follows moves along.
      if (next?.classList.contains('cmd-gap')) { this.shift([], 0); block(left); return; }
      const spring = kids.findIndex((k) => k.classList.contains('cmd-spring')), from = next ? kids.indexOf(next) : kids.length;
      this.shift(kids.slice(from, spring > from ? spring : undefined).filter((k) => !k.classList.contains('lifted')), w);
      block(left, w);
      return;
    }
    this.shift([], 0);
    if (t.kind === 'gap') block(t.el.offsetLeft);
    else if (t.kind === 'end') block(t.left);
    else if (t.kind === 'right') block(t.left, t.width);
    else this.slot.hidden = true;
  }

  /**
   * Drag an item (only while arranging). The place it leaves becomes an empty block, so the other buttons stay put.
   */
  private drag(e: PointerEvent, i: number, el: HTMLElement) {
    if (e.button !== 0 || !this.arranging) return;
    e.preventDefault(); e.stopPropagation(); // no text selection, no auto-scrolling the bar while dragging
    const x0 = e.clientX, y0 = e.clientY, k = this.scale(), scroll = this.el.scrollLeft;
    let moving = false, target: Target = { kind: 'away' };
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (!moving) { moving = true; el.classList.add('lifted'); }
      this.el.scrollLeft = scroll;
      el.style.transform = `translate(${(ev.clientX - x0) * k}px, ${(ev.clientY - y0) * k}px)`;
      target = this.targetAt(ev.clientX, ev.clientY, el);
      el.classList.toggle('away', target.kind === 'away');
      this.showTarget(target);
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true);
      el.classList.remove('lifted', 'away'); el.style.transform = '';
      this.hideMarks();
      if (!moving) return;
      // A drag isn't a click on whatever is under the pointer when it ends.
      const eat = (ce: Event) => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, true), 0);
      const flow = this.flow(), item = flow[i];
      if (target.kind === 'away') { const f = [...flow]; f[i] = item === '|' ? '' : GAP; this.save(f.filter((x) => x !== '')); return; }
      if (target.kind === 'gap' && target.idx === i) return;
      const f = [...flow];
      f[i] = GAP; // its old place stays empty
      if (target.kind === 'gap') f[target.idx] = item;
      else if (target.kind === 'side') {
        const at = target.idx + (target.after ? 1 : 0);
        // Beside a button: into the empty block there if there is one, else the rest moves along.
        if (f[at] === GAP) f[at] = item; else f.splice(at, 0, item);
      } else if (target.kind === 'right') {
        // Against the right edge: first thing after the spring.
        const s = f.indexOf(SPRING);
        if (s < 0) f.push(SPRING, item); else f.splice(s + 1, 0, item);
      } else {
        // Into the empty bar: that many empty blocks after the last item, then the button (before the spring).
        let s = f.indexOf(SPRING);
        if (s < 0) s = f.length;
        const add = Array<string>(target.blocks).fill(GAP);
        f.splice(s, 0, ...add, item);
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
      else if (id === SPRING) el = h('i', { class: 'cmd-spring' });
      else if (id === '|') { el = h('i', { class: 'cmd-sep' }); el.onpointerdown = (e) => this.drag(e, i, el); }
      else if (this.special[id]) { el = h('div', { class: 'cmd-special' }, this.special[id]()); el.addEventListener('pointerdown', (e) => this.drag(e, i, el), true); }
      else {
        const a = this.keys.actions.get(id)!, k = this.keys.label(id);
        el = h('button', { class: 'cmd-btn', title: `${a.label.replace(/…$/, '')}${k ? ` (${k})` : ''}` }, svgIcon(ICONS[this.icons[id] ?? 'select'], 16));
        if (a.checked) el.classList.add('toggle');
        el.onpointerdown = (e) => this.drag(e, i, el);
        el.onclick = () => { if (this.arranging) return; this.keys.run(id); this.refresh(); };
        (el as HTMLElement & { _act?: typeof a })._act = a;
      }
      el.dataset.idx = String(i);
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
