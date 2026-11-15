import type { Editor } from '../../core/editor';
import { isContainer, type VNode } from '../../core/model/types';
import { addLayer, deleteSelection, group } from '../../core/commands';
import { clear, h, svgIcon } from '../dom';
import { ICONS, type IconName } from '../icons';

const TYPE_ICON: Record<VNode['type'], IconName> = {
  layer: 'layer', group: 'group', path: 'path', rect: 'rect', star: 'radial', ellipse: 'ellipse', image: 'image', text: 'text', boolean: 'boolean', radial: 'radial',
};

/** Layer stack: tree of layers/groups/objects with drag-reorder, visibility, lock and rename. */
export class LayersPanel {
  readonly el: HTMLDivElement;
  private list: HTMLDivElement;
  private dragId: string | null = null;
  private lastClicked: string | null = null;

  constructor(private ed: Editor) {
    const s = ed.store;
    this.list = h('div', { class: 'layer-list', tabindex: '0' });
    const tools = h('div', { class: 'layer-tools' },
      h('button', { class: 'icon-btn small', title: 'New layer', onclick: () => addLayer(s) }, svgIcon(ICONS.plus)),
      h('button', { class: 'icon-btn small', title: 'Group selection (Ctrl+G)', onclick: () => group(s) }, svgIcon(ICONS.group)),
      h('button', { class: 'icon-btn small', title: 'Delete selection', onclick: () => deleteSelection(s) }, svgIcon(ICONS.trash)),
    );
    this.el = h('div', { class: 'layers' }, h('header', {}, h('span', {}, 'Layers'), tools), this.list);
    let queued = false;
    const re = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; this.render(); }); };
    s.on('structure', re);
    s.on('selection', re);
    s.on('load', re);
    s.on('change', re);
    this.render();
  }

  render() {
    const s = this.ed.store;
    const scroll = this.list.scrollTop;
    clear(this.list);
    const sel = new Set(s.selection);
    const walk = (ids: string[], depth: number) => {
      for (const id of [...ids].reverse()) {
        const n = s.get(id);
        if (!n) continue;
        this.list.append(this.row(n, depth, sel.has(id)));
        if (isContainer(n) && n.expanded !== false && n.children.length) walk(n.children, depth + 1);
      }
    };
    walk(s.doc.root, 0);
    this.list.scrollTop = scroll;
  }

  private row(n: VNode, depth: number, selected: boolean): HTMLElement {
    const s = this.ed.store;
    const container = isContainer(n);
    const caret = container
      ? h('button', { class: `caret${n.expanded !== false ? ' open' : ''}`, onclick: (e: Event) => { e.stopPropagation(); s.update(n.id, { expanded: n.expanded === false } as Partial<VNode>, true); this.render(); } }, svgIcon(ICONS.caret, 12))
      : h('span', { class: 'caret-spacer' });
    const name = h('span', { class: 'name' }, n.name);
    name.ondblclick = (e) => {
      e.stopPropagation();
      const input = h('input', { class: 'rename', value: n.name });
      name.replaceWith(input);
      input.focus(); input.select();
      const done = (ok: boolean) => { if (ok && input.value.trim()) { s.update(n.id, { name: input.value.trim() }); s.commit('Rename'); } this.render(); };
      input.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); };
      input.onblur = () => done(true);
    };
    const vis = h('button', { class: `row-btn${n.visible ? '' : ' off'}`, title: n.visible ? 'Hide' : 'Show', onclick: (e: Event) => { e.stopPropagation(); s.update(n.id, { visible: !n.visible }); s.commit(n.visible ? 'Show' : 'Hide'); } }, svgIcon(n.visible ? ICONS.eye : ICONS.eyeOff, 14));
    const lock = h('button', { class: `row-btn${n.locked ? ' on' : ''}`, title: n.locked ? 'Unlock' : 'Lock', onclick: (e: Event) => { e.stopPropagation(); s.update(n.id, { locked: !n.locked }); s.commit(n.locked ? 'Lock' : 'Unlock'); } }, svgIcon(n.locked ? ICONS.lock : ICONS.unlock, 14));
    const isActiveLayer = n.type === 'layer' && s.activeLayer === n.id;
    const row = h('div', {
      class: `layer-row type-${n.type}${selected ? ' selected' : ''}${isActiveLayer ? ' active-layer' : ''}${n.visible ? '' : ' hidden'}`,
      draggable: 'true',
      style: { paddingLeft: `${4 + depth * 14}px` },
    }, caret, h('span', { class: 'type-icon' }, svgIcon(ICONS[TYPE_ICON[n.type]], 14)), name, lock, vis);

    row.onclick = (e) => {
      if (n.type === 'layer') {
        s.activeLayer = n.id;
        if (!e.shiftKey && !(e.ctrlKey || e.metaKey)) { s.setSelection([]); s.scope = null; this.render(); return; }
      }
      // Clicking a node inside a group enters that group's scope.
      const parent = n.parent ? s.get(n.parent) : null;
      s.scope = parent && parent.type !== 'layer' ? parent.id : null;
      if (e.shiftKey && this.lastClicked) {
        const order = Array.from(this.list.querySelectorAll<HTMLElement>('.layer-row')).map((r) => r.dataset.id!);
        const a = order.indexOf(this.lastClicked), b = order.indexOf(n.id);
        const range = order.slice(Math.min(a, b), Math.max(a, b) + 1).filter((id) => s.get(id)?.parent === n.parent);
        s.setSelection([...new Set([...s.selection, ...range])]);
      } else if (e.ctrlKey || e.metaKey) {
        s.setSelection(s.selection.includes(n.id) ? s.selection.filter((x) => x !== n.id) : [...s.selection, n.id]);
      } else s.setSelection([n.id]);
      this.lastClicked = n.id;
    };
    row.dataset.id = n.id;

    // Drag & drop reorder: top/bottom quarter = before/after, middle = into container.
    row.ondragstart = (e) => { this.dragId = n.id; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', n.id); };
    row.ondragover = (e) => {
      if (!this.dragId || this.dragId === n.id) return;
      e.preventDefault();
      const r = row.getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      row.classList.remove('drop-before', 'drop-after', 'drop-into');
      row.classList.add(container && y > 0.25 && y < 0.75 ? 'drop-into' : y < 0.5 ? 'drop-before' : 'drop-after');
    };
    row.ondragleave = () => row.classList.remove('drop-before', 'drop-after', 'drop-into');
    row.ondrop = (e) => {
      e.preventDefault();
      const mode = row.classList.contains('drop-into') ? 'into' : row.classList.contains('drop-before') ? 'before' : 'after';
      row.classList.remove('drop-before', 'drop-after', 'drop-into');
      const drag = this.dragId;
      this.dragId = null;
      if (!drag || drag === n.id || s.isAncestor(drag, n.id)) return;
      const ids = s.selection.includes(drag) ? s.selection.filter((id) => !s.isAncestor(id, n.id) && id !== n.id) : [drag];
      if (mode === 'into' && isContainer(n)) {
        for (const id of ids) s.move(id, n.id);
      } else {
        // The list is displayed top-first, i.e. reversed paint order: "before" in the list = above = higher index.
        const parent = n.parent;
        for (const id of ids) {
          const sib = s.childrenOf(parent);
          const idx = sib.indexOf(n.id);
          s.move(id, parent, mode === 'before' ? idx + 1 : idx);
        }
      }
      s.commit('Reorder layers');
    };
    row.ondragend = () => { this.dragId = null; };
    return row;
  }
}
