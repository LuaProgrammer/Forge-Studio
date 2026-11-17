import type { Editor } from '../core/editor';
import { selectionBounds } from '../core/geometry/compute';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';
import { modal } from './dialogs';
import { PREFS, setPrefs, type TaskbarPrefs } from './prefs';

/** Everything that can be pinned on the task bar: an action id and its icon. */
export const TASK_ITEMS: { id: string; icon: IconName; short?: string }[] = [
  { id: 'path.union', icon: 'union' }, { id: 'path.difference', icon: 'subtract' }, { id: 'path.intersection', icon: 'intersect' },
  { id: 'path.exclusion', icon: 'exclude' }, { id: 'path.division', icon: 'division' }, { id: 'path.cutPath', icon: 'cutPath' },
  { id: 'path.combine', icon: 'combine' }, { id: 'path.breakApart', icon: 'breakApart' }, { id: 'path.splitPath', icon: 'splitPath' },
  { id: 'path.fracture', icon: 'fracture' }, { id: 'path.flatten', icon: 'flatten' },
  { id: 'path.toPath', icon: 'toPath' }, { id: 'path.strokeToPath', icon: 'strokeToPath' },
  { id: 'path.inset', icon: 'inset' }, { id: 'path.outset', icon: 'outset' }, { id: 'path.simplify', icon: 'simplify' }, { id: 'path.reverse', icon: 'reverse' },
  { id: 'object.group', icon: 'group' }, { id: 'object.ungroup', icon: 'group', short: 'Ungroup' },
  { id: 'edit.duplicate', icon: 'duplicate' }, { id: 'object.lock', icon: 'lock' }, { id: 'object.hide', icon: 'eyeOff' }, { id: 'edit.delete', icon: 'trash' },
  { id: 'object.flipH', icon: 'flipH' }, { id: 'object.flipV', icon: 'flipV' }, { id: 'object.rot90CW', icon: 'rotateT' },
  { id: 'object.top', icon: 'alignT', short: 'To front' }, { id: 'object.bottom', icon: 'alignB', short: 'To back' },
  { id: 'object.radial', icon: 'radial' }, { id: 'tool.builder', icon: 'builder' },
  { id: 'align.left', icon: 'alignL' }, { id: 'align.hcenter', icon: 'alignHC' }, { id: 'align.right', icon: 'alignR' },
  { id: 'align.top', icon: 'alignT' }, { id: 'align.vcenter', icon: 'alignVC' }, { id: 'align.bottom', icon: 'alignB' },
];
export const TASK_DEFAULT = ['path.union', 'path.difference', 'path.intersection', 'path.exclusion', 'path.division', 'path.combine', 'path.breakApart', 'object.group', 'edit.duplicate', 'object.lock'];

const prefs = (): TaskbarPrefs => ({ items: TASK_DEFAULT, rows: 1, offset: null, ...(PREFS.taskbar ?? {}) });

/**
 * Contextual task bar (Illustrator / Photoshop): floats just under the selection with the commands you pinned.
 * Drag its grip to park it somewhere else (it stays there); ⋯ pins and orders items, switches to two rows,
 * resets its position or hides it.
 */
export class TaskBar {
  readonly el: HTMLDivElement;
  enabled = true;
  private menu: HTMLElement | null = null;

  constructor(private ed: Editor, private keys: Keymap, private host: HTMLElement) {
    this.el = h('div', { class: 'taskbar', hidden: true });
    host.append(this.el);
    const re = () => { this.build(); this.place(); };
    ed.store.on('selection', re);
    ed.store.on('tool', re);
    ed.store.on('load', re);
    document.addEventListener('pointerdown', (e) => { if (this.menu && !this.menu.contains(e.target as Node)) this.closeMenu(); }, true);
    this.build();
  }

  private label(id: string) { const it = TASK_ITEMS.find((x) => x.id === id); return it?.short ?? this.keys.actions.get(id)?.label ?? id; }

  build() {
    const p = prefs();
    const items = p.items.filter((id) => this.keys.actions.has(id) && TASK_ITEMS.some((x) => x.id === id));
    const grip = h('div', { class: 'tb-grip', title: 'Drag to move the bar' }, svgIcon(ICONS.grip, 12));
    grip.onpointerdown = (e) => this.drag(e);
    const btns = items.map((id) => {
      const it = TASK_ITEMS.find((x) => x.id === id)!;
      const a = this.keys.actions.get(id)!;
      const k = this.keys.label(id);
      const b = h('button', { class: 'tb-item', title: `${this.label(id)}${k ? ` (${k})` : ''}` }, svgIcon(ICONS[it.icon], 18));
      b.onclick = () => { this.keys.run(id); this.refreshEnabled(); };
      (b as HTMLButtonElement & { _act?: typeof a })._act = a;
      return b;
    });
    const more = h('button', { class: 'tb-item tb-more', title: 'More options' }, svgIcon(ICONS.more, 18));
    more.onclick = (e) => { e.stopPropagation(); this.moreMenu(more); };
    const cols = p.rows === 2 ? Math.ceil((btns.length + 1) / 2) : btns.length + 1;
    const grid = h('div', { class: 'tb-items', style: { gridTemplateColumns: `repeat(${cols}, 30px)` } }, ...btns, more);
    this.el.replaceChildren(grip, grid);
    this.refreshEnabled();
  }

  private refreshEnabled() {
    this.el.querySelectorAll<HTMLButtonElement>('.tb-item').forEach((b) => {
      const a = (b as HTMLButtonElement & { _act?: { enabled?: () => boolean } })._act;
      b.classList.toggle('disabled', !!a?.enabled && !a.enabled());
    });
  }

  /** Called after every canvas render: follow the selection, hide while dragging. */
  place() {
    const ed = this.ed, s = ed.store;
    const b = selectionBounds(s);
    const show = this.enabled && !!b && s.selection.length > 0 && (ed.tool?.id === 'select' || ed.tool?.id === 'direct') && !ed.tool.busy?.();
    this.el.hidden = !show;
    if (!show || !b) return;
    const p = prefs();
    const W = this.host.clientWidth, H = this.host.clientHeight;
    const w = this.el.offsetWidth, hh = this.el.offsetHeight;
    let x: number, y: number;
    if (p.offset) { x = p.offset.x; y = p.offset.y; }
    else {
      const vp = ed.viewport;
      const a = vp.toScreen({ x: b.x, y: b.y }), c = vp.toScreen({ x: b.x + b.w, y: b.y + b.h });
      x = (a.x + c.x) / 2 - w / 2;
      y = c.y + 46; // below the handles and the size label
      if (y + hh > H - 8) y = a.y - hh - 14; // no room below: go above
    }
    x = Math.max(6, Math.min(W - w - 6, x));
    y = Math.max(24, Math.min(H - hh - 6, y));
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    this.refreshEnabled();
  }

  private drag(e: PointerEvent) {
    e.preventDefault();
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(this.el.style.transform);
    const x0 = m ? +m[1] : 0, y0 = m ? +m[2] : 0, px = e.clientX, py = e.clientY;
    let off = { x: x0, y: y0 };
    const mv = (ev: PointerEvent) => {
      off = { x: x0 + ev.clientX - px, y: y0 + ev.clientY - py };
      setPrefs({ taskbar: { ...prefs(), offset: off } });
      this.place();
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  }

  private moreMenu(anchor: HTMLElement) {
    this.closeMenu();
    const p = prefs();
    const item = (label: string, run: () => void, check?: boolean) => h('button', { class: `menu-item${check !== undefined ? ' checkable' : ''}${check ? ' checked' : ''}`, onclick: () => { this.closeMenu(); run(); } }, h('span', {}, label));
    const m = h('div', { class: 'ctx-menu' },
      item('Pin items and order…', () => this.customize()),
      item('Two rows', () => { setPrefs({ taskbar: { ...p, rows: p.rows === 2 ? 1 : 2 } }); this.build(); this.place(); }, p.rows === 2),
      h('div', { class: 'menu-sep' }),
      item('Reset bar position', () => { setPrefs({ taskbar: { ...p, offset: null } }); this.place(); }),
      item('Reset items', () => { setPrefs({ taskbar: { ...p, items: [...TASK_DEFAULT] } }); this.build(); this.place(); }),
      h('div', { class: 'menu-sep' }),
      item('Hide bar', () => this.onHide()));
    document.body.append(m);
    const r = anchor.getBoundingClientRect(), mr = m.getBoundingClientRect();
    m.style.left = `${Math.min(r.left, window.innerWidth - mr.width - 4)}px`;
    m.style.top = `${r.bottom + mr.height + 4 > window.innerHeight ? r.top - mr.height - 4 : r.bottom + 4}px`;
    this.menu = m;
  }
  private closeMenu() { this.menu?.remove(); this.menu = null; }
  onHide: () => void = () => {};

  /** Pick which commands sit on the bar and in what order (drag the rows, tick the boxes). */
  customize() {
    const p = prefs();
    let order = [...p.items.filter((id) => TASK_ITEMS.some((x) => x.id === id)), ...TASK_ITEMS.map((x) => x.id).filter((id) => !p.items.includes(id))];
    const on = new Set(p.items);
    const list = h('div', { class: 'tbc-list' });
    const rows = h('input', { type: 'checkbox' });
    rows.checked = p.rows === 2;
    const save = () => { setPrefs({ taskbar: { ...prefs(), items: order.filter((id) => on.has(id)), rows: rows.checked ? 2 : 1 } }); this.build(); this.place(); };
    rows.onchange = save;
    let dragging: string | null = null;
    const fill = () => list.replaceChildren(...order.filter((id) => this.keys.actions.has(id)).map((id) => {
      const it = TASK_ITEMS.find((x) => x.id === id)!;
      const cb = h('input', { type: 'checkbox' });
      cb.checked = on.has(id);
      cb.onchange = () => { if (cb.checked) on.add(id); else on.delete(id); row.classList.toggle('off', !cb.checked); save(); };
      const row = h('div', { class: `tbc-row${on.has(id) ? '' : ' off'}`, draggable: 'true' }, h('span', { class: 'tbc-grip' }, svgIcon(ICONS.grip, 12)), cb, svgIcon(ICONS[it.icon], 16), h('span', {}, this.label(id)));
      row.ondragstart = (e) => { dragging = id; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', id); };
      row.ondragover = (e) => {
        if (!dragging || dragging === id) return;
        e.preventDefault();
        const r = row.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
        order = order.filter((x) => x !== dragging);
        order.splice(order.indexOf(id) + (after ? 1 : 0), 0, dragging);
        fill(); save();
      };
      row.ondragend = () => { dragging = null; };
      return row;
    }));
    fill();
    modal('Contextual Task Bar', h('div', { class: 'form' },
      h('p', { class: 'hint' }, 'Ticked commands are pinned to the bar, top to bottom = left to right. Drag rows to reorder.'),
      list, h('label', { class: 'check' }, rows, h('span', {}, 'Two rows'))));
  }
}
