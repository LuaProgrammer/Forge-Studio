import type { Editor } from '../../core/editor';
import { multiply } from '../../core/math/matrix';
import { isContainer, type BlendMode, type VNode } from '../../core/model/types';
import { worldBounds } from '../../core/geometry/compute';
import { addLayer, deleteSelection, duplicate } from '../../core/commands';
import { contextMenu } from '../ctxmenu';
import { syncRanges } from '../mathfield';
import { clear, h, svgIcon } from '../dom';
import { ICONS } from '../icons';

/** Illustrator's layer colors, by top-level layer order. */
const LAYER_COLORS = ['#4f80ff', '#ff4f4f', '#4fd34f', '#4fa8ff', '#ff4fff', '#ffcf4f', '#ff9a4f', '#9a4fff', '#4fd3c8', '#c84f7a'];
const TYPE_NAMES: Record<VNode['type'], string> = { layer: 'Layers', group: 'Groups', path: 'Paths', rect: 'Shapes', ellipse: 'Shapes', star: 'Shapes', image: 'Images', text: 'Text', boolean: 'Compound shapes', radial: 'Radial arrays', offset: 'Offsets', clone: 'Clones' };
const THUMB = 22;
/** Color tags (SurfacePaint): name, color. */
export const TAGS: [string, string][] = [['Red', '#e5484d'], ['Orange', '#f2994a'], ['Yellow', '#f2c94c'], ['Green', '#46a758'], ['Teal', '#12a594'], ['Blue', '#3e8ef7'], ['Violet', '#8e4ec6'], ['Pink', '#d6409f'], ['Gray', '#8b8d98']];

/**
 * Layers (Illustrator): compact rows with visibility and lock columns, the layer's color, a thumbnail of the art,
 * the name, the target circle (click to select that object; a double ring marks selected art) and the
 * selected-art square. Search and a type filter on top; Locate Object, New Layer and Delete below.
 */
export class LayersPanel {
  readonly el: HTMLDivElement;
  private list: HTMLDivElement;
  private count: HTMLSpanElement;
  private search: HTMLInputElement;
  private dragId: string | null = null;
  private lastClicked: string | null = null;
  private hiddenTypes = new Set<string>();
  private thumbs = new Map<string, { rev: number; url: string }>();
  private pending: { id: string; img: HTMLElement }[] = [];
  private thumbQueued = false;

  constructor(private ed: Editor) {
    const s = ed.store;
    this.list = h('div', { class: 'layer-list', tabindex: '0' });
    this.search = h('input', { type: 'search', class: 'ly-search', placeholder: 'Search All' });
    this.search.onkeydown = (e) => e.stopPropagation();
    this.search.oninput = () => this.render();
    const filter = h('button', { class: 'icon-btn small', title: 'Show only some kinds of objects' }, svgIcon(ICONS.filter, 14));
    filter.onclick = (e) => { e.stopPropagation(); this.filterMenu(filter); };
    this.count = h('span', { class: 'ly-count' });
    const btn = (icon: keyof typeof ICONS, title: string, fn: () => void) => h('button', { class: 'icon-btn small', title, onclick: fn }, svgIcon(ICONS[icon], 15));
    const foot = h('footer', { class: 'ly-foot' }, this.count, h('span', { class: 'spacer' }),
      btn('locate', 'Locate Object (scroll to the selection)', () => this.locate()),
      btn('sublayer', 'Create New Sublayer (inside the active layer)', () => addLayer(s, true)),
      btn('newLayer', 'Create New Layer', () => addLayer(s)),
      btn('trash', 'Delete Selection', () => deleteSelection(s)));
    this.el = h('div', { class: 'layers' }, h('div', { class: 'ly-top' }, this.search, filter), this.list, foot);
    let queued = false;
    const re = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; this.render(); }); };
    s.on('structure', re); s.on('selection', re); s.on('load', re); s.on('change', re);
    this.render();
  }

  private colorOf(id: string) {
    const s = this.ed.store;
    const layer = s.layerOf(id) ?? id;
    const i = s.doc.root.filter((r) => s.get(r)?.type === 'layer').indexOf(layer);
    return LAYER_COLORS[(i < 0 ? 0 : i) % LAYER_COLORS.length];
  }

  render() {
    const s = this.ed.store;
    const scroll = this.list.scrollTop;
    clear(this.list);
    this.pending = [];
    const sel = new Set(s.selection);
    const q = this.search.value.trim().toLowerCase();
    // With a search or type filter, show matching objects and the containers on the way to them.
    const matches = (n: VNode) => (!q || n.name.toLowerCase().includes(q)) && (!this.hiddenTypes.size || !this.hiddenTypes.has(TYPE_NAMES[n.type]));
    const filtering = !!q || this.hiddenTypes.size > 0;
    const shown = (id: string): boolean => { const n = s.get(id); if (!n) return false; if (!filtering || matches(n)) return true; return isContainer(n) && n.children.some(shown); };
    const walk = (ids: string[], depth: number) => {
      for (const id of [...ids].reverse()) {
        const n = s.get(id);
        if (!n || !shown(id)) continue;
        this.list.append(this.row(n, depth, sel.has(id), this.hasSelectedInside(n, sel)));
        if (isContainer(n) && (n.expanded !== false || filtering) && n.children.length) walk(n.children, depth + 1);
      }
    };
    walk(s.doc.root, 0);
    const layers = Object.values(s.doc.nodes).filter((x) => x.type === 'layer').length;
    this.count.textContent = `${layers} Layer${layers === 1 ? '' : 's'}`;
    this.list.scrollTop = scroll;
    this.queueThumbs();
  }

  private hasSelectedInside(n: VNode, sel: Set<string>): boolean {
    if (!isContainer(n)) return false;
    return n.children.some((c) => sel.has(c) || this.hasSelectedInside(this.ed.store.get(c)!, sel));
  }

  private row(n: VNode, depth: number, selected: boolean, inner: boolean): HTMLElement {
    const s = this.ed.store;
    const container = isContainer(n);
    const color = this.colorOf(n.id);
    // Right side, Inkscape order: opacity & blending, lock (faint while unlocked), visibility.
    const vis = h('button', { class: `ly-col${n.visible ? '' : ' off'}`, title: n.visible ? 'Hide' : 'Show' }, svgIcon(n.visible ? ICONS.eye : ICONS.eyeOff, 14));
    vis.onclick = (e) => { e.stopPropagation(); s.update(n.id, { visible: !n.visible }); s.commit(n.visible ? 'Show' : 'Hide'); };
    const lock = h('button', { class: `ly-col${n.locked ? ' on' : ' faint'}`, title: n.locked ? 'Unlock' : 'Lock' }, svgIcon(n.locked ? ICONS.lock : ICONS.unlock, 13));
    lock.onclick = (e) => { e.stopPropagation(); s.update(n.id, { locked: !n.locked }); s.commit(n.locked ? 'Lock' : 'Unlock'); };
    const changed = n.style.opacity < 1 || n.style.blendMode !== 'normal';
    const blend = h('button', { class: `ly-col${changed ? ' on' : ' faint'}`, title: `Opacity ${Math.round(n.style.opacity * 100)}% · ${n.style.blendMode}` }, svgIcon(ICONS.transparency, 13));
    blend.onclick = (e) => { e.stopPropagation(); this.blendPopover(n.id, blend); };
    const caret = container && n.children.length
      ? h('button', { class: `caret${n.expanded !== false ? ' open' : ''}`, onclick: (e: Event) => { e.stopPropagation(); s.update(n.id, { expanded: n.expanded === false } as Partial<VNode>, true); this.render(); } }, svgIcon(ICONS.caret, 10))
      : h('span', { class: 'caret-spacer' });
    const thumb = h('span', { class: 'ly-thumb' });
    this.pending.push({ id: n.id, img: thumb });
    const par = n.parent ? s.get(n.parent) : null;
    const clipSrc = par?.type === 'group' && par.clip && par.children[par.children.length - 1] === n.id;
    const label = n.type === 'layer' || n.name ? n.name : `<${TYPE_NAMES[n.type]}>`;
    const name = h('span', { class: 'name' }, clipSrc ? h('i', { class: 'ly-clip', title: par!.type === 'group' && par.clip === 'mask' ? 'Mask' : 'Clipping path' }, svgIcon(ICONS.clipMask, 12)) : null, label);
    name.ondblclick = (e) => {
      e.stopPropagation();
      const input = h('input', { class: 'rename', value: n.name });
      name.replaceWith(input);
      input.focus(); input.select();
      const done = (ok: boolean) => { if (ok && input.value.trim()) { s.update(n.id, { name: input.value.trim() }); s.commit('Rename'); } this.render(); };
      input.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); };
      input.onblur = () => done(true);
    };
    void inner;
    const isActiveLayer = n.type === 'layer' && s.activeLayer === n.id;
    const tag = n.tag ?? (n.type === 'layer' ? color : '');
    const row = h('div', {
      class: `layer-row type-${n.type}${selected ? ' selected' : ''}${isActiveLayer ? ' active-layer' : ''}${n.visible ? '' : ' hidden'}${tag ? ' tagged' : ''}`,
      draggable: 'true',
    }, h('span', { class: 'ly-bar', style: { background: tag || 'transparent' } }),
      h('span', { class: 'ly-indent', style: { width: `${depth * 14}px` } }), caret, thumb, name, blend, lock, vis);
    row.style.setProperty('--ly', tag || color);
    row.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); if (!s.selection.includes(n.id) && n.type !== 'layer') s.setSelection([n.id]); this.rowMenu(n, e.clientX, e.clientY); };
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

  /** Opacity slider and blend modes for one row (Inkscape's Layers and Objects popover). */
  private blendPopover(id: string, anchor: HTMLElement) {
    const s = this.ed.store, n = s.get(id)!;
    const r = anchor.getBoundingClientRect();
    const op = h('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(n.style.opacity * 100)) });
    const pv = h('span', { class: 'pv' }, `${Math.round(n.style.opacity * 100)}%`);
    op.oninput = () => { s.update(id, { style: { ...s.get(id)!.style, opacity: +op.value / 100 } }); pv.textContent = `${op.value}%`; };
    op.onchange = () => s.commit('Opacity');
    const modes: BlendMode[][] = [['normal'], ['darken', 'multiply', 'color-burn'], ['lighten', 'screen', 'color-dodge'], ['overlay', 'soft-light', 'hard-light'], ['difference', 'exclusion'], ['hue', 'saturation', 'color', 'luminosity']];
    const nice = (m: string) => m.replace('-', ' ').replace(/^./, (c) => c.toUpperCase());
    const radios = modes.map((g) => h('div', { class: 'bl-group' }, ...g.map((m) => {
      const rb = h('input', { type: 'radio', name: 'vf-blend' });
      rb.checked = s.get(id)!.style.blendMode === m;
      rb.onchange = () => { s.update(id, { style: { ...s.get(id)!.style, blendMode: m } }); s.commit('Blend mode'); };
      return h('label', { class: 'check' }, rb, h('span', {}, nice(m)));
    })));
    const pop = h('div', { class: 'cb-pop ly-blend' }, h('div', { class: 'snap-head' }, 'Opacity'), h('div', { class: 'row' }, op, pv), h('div', { class: 'snap-head' }, 'Blend mode'), ...radios);
    pop.style.left = `${Math.min(r.left - 120, window.innerWidth - 300)}px`; pop.style.top = `${Math.min(r.bottom + 4, window.innerHeight - 380)}px`;
    pop.addEventListener('keydown', (e) => e.stopPropagation());
    document.body.append(pop);
    syncRanges(pop);
    const off = (e: Event) => { if (!pop.contains(e.target as Node)) { pop.remove(); document.removeEventListener('pointerdown', off, true); } };
    setTimeout(() => document.addEventListener('pointerdown', off, true));
  }

  /** Right-click on a row: rename, color tag, and the usual object commands. */
  private rowMenu(n: VNode, x: number, y: number) {
    const s = this.ed.store;
    const tag = (c: string | undefined) => { const ids = s.selection.includes(n.id) ? s.selection : [n.id]; for (const id of ids) s.update(id, { tag: c } as Partial<VNode>, true); s.emit('change'); s.commit('Color tag'); };
    contextMenu(x, y, [
      { head: n.name },
      { label: 'Rename', icon: 'edit', run: () => (this.list.querySelector(`[data-id="${n.id}"] .name`) as HTMLElement | null)?.dispatchEvent(new MouseEvent('dblclick')) },
      { label: 'Color tag', icon: 'color', sub: [{ label: 'None', run: () => tag(undefined), check: !n.tag }, null, ...TAGS.map(([name, c]) => ({ label: name, swatch: c, run: () => tag(c), check: n.tag === c }))] },
      null,
      ...(n.type === 'layer' ? [{ label: 'New sublayer', icon: 'sublayer' as const, run: () => { s.activeLayer = n.id; addLayer(s, true); } }, { label: 'Delete layer', icon: 'trash' as const, run: () => { s.remove(n.id); s.commit('Delete layer'); } }]
        : [{ label: 'Duplicate', icon: 'duplicate' as const, run: () => duplicate(s) }, { label: 'Delete', icon: 'trash' as const, run: () => deleteSelection(s) }]),
      { label: n.locked ? 'Unlock' : 'Lock', icon: n.locked ? 'unlock' : 'lock', run: () => { s.update(n.id, { locked: !n.locked }); s.commit('Lock'); } },
      { label: n.visible ? 'Hide' : 'Show', icon: n.visible ? 'eyeOff' : 'eye', run: () => { s.update(n.id, { visible: !n.visible }); s.commit('Visibility'); } },
    ]);
  }

  // ───────────── thumbnails ─────────────
  private queueThumbs() {
    if (this.thumbQueued) return;
    this.thumbQueued = true;
    requestAnimationFrame(() => { this.thumbQueued = false; this.drawThumbs(); });
  }

  /** Thumbnails are drawn by the renderer into a small canvas and cached by the node's revision. */
  private drawThumbs() {
    const s = this.ed.store;
    const t0 = performance.now();
    while (this.pending.length) {
      const { id, img } = this.pending.shift()!;
      const n = s.get(id);
      if (!n) continue;
      let c = this.thumbs.get(id);
      if (!c || c.rev !== n.rev) { c = { rev: n.rev, url: this.thumb(id) }; this.thumbs.set(id, c); }
      img.style.backgroundImage = c.url ? `url(${c.url})` : '';
      if (performance.now() - t0 > 12 && this.pending.length) { this.queueThumbs(); return; }
    }
  }

  private thumb(id: string): string {
    const s = this.ed.store, n = s.get(id)!;
    const k = Math.max(1, Math.round(window.devicePixelRatio || 1));
    const size = THUMB * k;
    const b = n.type === 'layer' ? { x: 0, y: 0, w: s.doc.width, h: s.doc.height } : worldBounds(s, id);
    if (!b || b.w <= 0 || b.h <= 0) return '';
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d')!;
    const pad = 2 * k, sc = (size - pad * 2) / Math.max(b.w, b.h);
    const ox = (size - b.w * sc) / 2 - b.x * sc, oy = (size - b.h * sc) / 2 - b.y * sc;
    const base = multiply([sc, 0, 0, sc, ox, oy], s.worldMatrix(n.parent));
    try { this.ed.renderer.draw(ctx, base, [id], { hidden: new Set([id]) }); } catch { return ''; }
    return cv.toDataURL();
  }

  private locate() {
    const s = this.ed.store, id = s.selection[s.selection.length - 1];
    if (!id) return;
    for (const a of s.ancestors(id)) { const n = s.get(a); if (n && isContainer(n) && n.expanded === false) s.update(a, { expanded: true } as Partial<VNode>, true); }
    this.render();
    this.list.querySelector<HTMLElement>(`[data-id="${id}"]`)?.scrollIntoView({ block: 'center' });
  }

  private filterMenu(anchor: HTMLElement) {
    document.querySelector('.ly-filter')?.remove();
    const kinds = [...new Set(Object.values(TYPE_NAMES))].filter((k) => k !== 'Layers');
    const r = anchor.getBoundingClientRect();
    const m = h('div', { class: 'ctx-menu ly-filter', style: { left: `${r.left}px`, top: `${r.bottom + 2}px` } },
      h('div', { class: 'ctx-title' }, 'Show'),
      ...kinds.map((k) => {
        const b = h('button', { class: `menu-item checkable${this.hiddenTypes.has(k) ? '' : ' checked'}` }, h('span', {}, k));
        b.onclick = (e) => { e.stopPropagation(); if (this.hiddenTypes.has(k)) this.hiddenTypes.delete(k); else this.hiddenTypes.add(k); b.classList.toggle('checked'); anchor.classList.toggle('active', this.hiddenTypes.size > 0); this.render(); };
        return b;
      }));
    document.body.append(m);
    const off = (e: Event) => { if (!m.contains(e.target as Node)) { m.remove(); document.removeEventListener('pointerdown', off, true); } };
    setTimeout(() => document.addEventListener('pointerdown', off, true));
  }
}
