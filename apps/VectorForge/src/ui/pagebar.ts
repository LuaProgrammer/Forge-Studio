// The Page tool's action bar: floats under the picked page (like the selection's task bar) with New page, Duplicate
// page (with everything on it, Ctrl+D) and Delete page.
import type { Editor } from '../core/editor';
import type { ArtboardTool } from '../core/tools/artboard-tool';
import { allArtboards, artboardById } from '../core/artboards';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';

export class PageBar {
  readonly el: HTMLDivElement;
  enabled = true;
  constructor(private ed: Editor, private host: HTMLElement) {
    const btn = (icon: IconName, title: string, fn: (t: ArtboardTool) => void) => {
      const b = h('button', { class: 'tb-item', title }, svgIcon(ICONS[icon], 18));
      b.onclick = () => { const t = this.tool(); if (t) { fn(t); this.place(); } };
      return b;
    };
    this.el = h('div', { class: 'taskbar pagebar', hidden: true },
      h('div', { class: 'tb-items', style: { gridTemplateColumns: 'repeat(3, 30px)', gridTemplateRows: '28px' } },
        btn('pageNew', 'New page beside the others', (t) => t.addNew()),
        btn('pageDuplicate', 'Duplicate page with everything on it (Ctrl+D)', (t) => t.duplicate()),
        btn('trash', 'Delete page (Delete); delete them all and the canvas has no page', (t) => t.remove())));
    host.append(this.el);
    ed.store.on('tool', () => this.place());
  }
  private tool(): ArtboardTool | null { return this.ed.tool?.id === 'artboard' ? (this.ed.tools.get('artboard') as ArtboardTool) : null; }

  /** After every render: under the picked page, centred; hidden while dragging or in other tools. */
  place() {
    const t = this.tool(), s = this.ed.store;
    const a = t ? artboardById(s.doc, t.picked) ?? allArtboards(s.doc)[0] : null;
    const show = this.enabled && !!t && !!a && !t.busy();
    this.el.hidden = !show;
    if (!show || !a) return;
    const del = this.el.querySelectorAll('.tb-item')[2] as HTMLElement;
    del.classList.toggle('disabled', false);
    const vp = this.ed.viewport, W = this.host.clientWidth, H = this.host.clientHeight;
    const p0 = vp.toScreen({ x: a.x, y: a.y + a.h }), p1 = vp.toScreen({ x: a.x + a.w, y: a.y + a.h });
    const w = this.el.offsetWidth, hh = this.el.offsetHeight;
    const x = Math.max(6, Math.min(W - w - 6, (p0.x + p1.x) / 2 - w / 2));
    const y = Math.max(24, Math.min(H - hh - 6, Math.max(p0.y, p1.y) + 14));
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
}
