// Symbols panel (Inkscape, Ctrl+Shift+Y): this document's symbols and the built-in Game UI set. Click places one in
// the middle of the view, dragging drops it where you let go; either way it's a clone of the symbol. Right-click a
// document symbol to rename or delete it. Object › Objects to Symbol makes new ones.
import type { Editor } from '../../core/editor';
import { geomKey, worldBounds } from '@forge/drawing/geometry/compute';
import { importSVGInto } from '../../io/svg-import';
import { deleteSymbol, objectsToSymbol, placeSymbol, symbolList } from '../../core/symbols';
import { GAME_UI, type BuiltinSymbol } from '../../core/symbolsets';
import { askText, askYesNo } from '../dialogs';
import { contextMenu } from '../ctxmenu';
import { h, svgIcon } from '../dom';
import { ICONS } from '../icons';
import { Panel } from '../widgets';

const thumbs = new Map<string, { key: string | number; url: string }>();

export class SymbolsPanel extends Panel {
  private q = '';
  /** Screen point → world point when it's over the canvas (set by the app). */
  dropAt: (x: number, y: number) => { x: number; y: number } | null = () => null;
  constructor(ed: Editor) { super(ed, 'symbols'); this.rebuild(); }

  private thumb(id: string): string {
    const s = this.ed.store, key = geomKey(s, id), hit = thumbs.get(id);
    if (hit && hit.key === key) return hit.url;
    const b = worldBounds(s, id);
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    if (b && b.w > 0 && b.h > 0) {
      const k = 56 / Math.max(b.w, b.h);
      this.ed.renderer.draw(c.getContext('2d')!, [k, 0, 0, k, 32 - (b.x + b.w / 2) * k, 32 - (b.y + b.h / 2) * k], [id]);
    }
    const url = c.toDataURL();
    thumbs.set(id, { key, url });
    return url;
  }

  /** The center of the view, in world space. */
  private viewCenter() { const vp = this.ed.viewport; return vp.toWorld({ x: vp.width / 2, y: vp.height / 2 }); }

  /** A built-in symbol becomes a document symbol the first time it's used. */
  private master(b: BuiltinSymbol): string | null {
    const s = this.ed.store;
    const have = symbolList(s).find((x) => x.key === b.key);
    if (have) return have.id;
    const g = importSVGInto(s, b.svg, b.name);
    if (!g) return null;
    const clone = objectsToSymbol(s, b.name, b.key, [g]);
    if (clone) s.remove(clone);
    return symbolList(s).find((x) => x.key === b.key)?.id ?? null;
  }

  private place(get: () => string | null, at?: { x: number; y: number }) {
    const s = this.ed.store, m = get();
    if (!m) return;
    const p = at ?? this.viewCenter();
    placeSymbol(s, m, p.x, p.y);
    s.commit('Place symbol');
  }

  /** Click places in the view's middle; a drag drops it on the canvas. */
  private tile(title: string, img: string, get: () => string | null, menu?: (e: MouseEvent) => void) {
    const b = h('button', { class: 'sym', title }, h('img', { src: img, alt: '', draggable: 'false' }));
    b.onpointerdown = (e) => {
      if (e.button !== 0) return;
      const x0 = e.clientX, y0 = e.clientY;
      let ghost: HTMLElement | null = null;
      const mv = (ev: PointerEvent) => {
        if (!ghost && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        ghost ??= document.body.appendChild(h('img', { class: 'sym-ghost', src: img, alt: '' }));
        ghost.style.left = `${ev.clientX - 20}px`; ghost.style.top = `${ev.clientY - 20}px`;
      };
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        if (!ghost) { this.place(get); return; }
        ghost.remove();
        const w = this.dropAt(ev.clientX, ev.clientY);
        if (w) this.place(get, w);
      };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    };
    if (menu) b.oncontextmenu = (e) => { e.preventDefault(); menu(e); };
    return b;
  }

  build() {
    const s = this.ed.store, q = this.q.toLowerCase();
    const find = h('input', { type: 'search', class: 'sym-find', placeholder: 'Search symbols…', value: this.q });
    find.onkeydown = (e) => e.stopPropagation();
    find.oninput = () => { this.q = find.value; this.rebuild(); const f = this.el.querySelector<HTMLInputElement>('.sym-find'); f?.focus(); f?.setSelectionRange(f.value.length, f.value.length); };
    const mine = symbolList(s).filter((x) => !q || x.name.toLowerCase().includes(q));
    const ui = GAME_UI.filter((x) => !q || x.name.toLowerCase().includes(q));
    const head = (t: string, n: number) => h('div', { class: 'sym-head' }, h('span', {}, t), h('span', { class: 'pv' }, String(n)));
    this.el.append(find,
      head('This document', mine.length),
      mine.length ? h('div', { class: 'sym-grid' }, ...mine.map((x) => this.tile(x.name, this.thumb(x.id), () => x.id, (e) => contextMenu(e.clientX, e.clientY, [
        { label: 'Rename…', icon: 'edit', run: () => askText('Rename symbol', 'Name', x.name, (v) => { if (!v) return; x.name = v; const m = s.get(x.id); if (m) m.name = v; s.emit('structure'); s.commit('Rename symbol'); }) },
        { label: 'Delete symbol', icon: 'trash', run: () => askYesNo('Delete symbol', `Delete “${x.name}”? Its clones become plain objects.`, 'Delete', () => { deleteSymbol(s, x.id); s.emit('structure'); s.commit('Delete symbol'); }) },
      ])))) : h('p', { class: 'hint' }, 'Select objects and use Object › Objects to Symbol.'),
      head('Game UI', ui.length),
      h('div', { class: 'sym-grid' }, ...ui.map((x) => this.tile(x.name, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(x.svg)}`, () => this.master(x)))),
      h('div', { class: 'row' }, h('button', { class: 'btn small', title: 'Ctrl+Shift+Alt+M', onclick: () => { if (objectsToSymbol(s)) s.commit('Objects to symbol'); } }, svgIcon(ICONS.symbols, 12), 'Selection to symbol')));
  }
}
