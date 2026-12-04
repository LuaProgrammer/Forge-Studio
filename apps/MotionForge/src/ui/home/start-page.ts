// The Home page (VectorForge's): an empty space with the New Composition panel open in the middle. Close the panel and
// only two buttons are left where it was: New Composition (opens it again) and Open. It shows at start (unless turned
// off in Preferences › Files), when the last composition closes, and from the Home button before the menu bar.
import { openFileDialog } from '../../app/open';
import { MODK, h } from '../../core/util';
import { Prefs, setPrefs } from '../../state/prefs';
import { icon } from '../icons';
import { createComposition, newView } from './new-view';

type Rect = { x: number; y: number; w: number; h: number };

export const StartPage = {
  el: h('div', { class: 'home-page' }) as HTMLElement,
  closed: false,
  /** Called when Home shows: the panel, fresh (new name), open again. */
  show() { this.closed = false; this.draw(); },
  hide() { this.el.replaceChildren(); },
  draw() {
    if (this.closed) { this.el.replaceChildren(this.buttons()); return; }
    const view = newView({ variant: 'page', done: createComposition });
    const head = h('header', { class: 'home-head' }, h('span', null, 'New Composition'), h('button', { class: 'ibtn', title: 'Close', html: icon('x', 10), onclick: () => { this.closed = true; this.draw(); } }));
    const panel = h('div', { class: 'home-panel' }, head, h('div', { class: 'home-panel-body' }, view.el));
    const stage = h('div', { class: 'home-stage free' }, panel);
    this.el.replaceChildren(stage);
    this.movable(stage, panel, head);
  },
  /**
   * The panel moves by its header and is resized from any edge or corner, like a window; where it was and how big it
   * was are remembered. Double-click the header to center it again.
   */
  movable(stage: HTMLElement, panel: HTMLElement, head: HTMLElement) {
    const fit = (r: Rect): Rect => {
      const sw = stage.clientWidth, sh = stage.clientHeight;
      const w = Math.max(Math.min(560, sw - 16), Math.min(sw - 16, r.w)), hh = Math.max(Math.min(360, sh - 16), Math.min(sh - 16, r.h));
      return { w, h: hh, x: Math.max(8, Math.min(sw - w - 8, r.x)), y: Math.max(8, Math.min(sh - hh - 8, r.y)) };
    };
    const centered = (): Rect => { const w = Math.min(980, stage.clientWidth - 48), hh = Math.min(640, stage.clientHeight - 48); return { w, h: hh, x: (stage.clientWidth - w) / 2, y: (stage.clientHeight - hh) / 2 }; };
    let r: Rect = { x: 0, y: 0, w: 0, h: 0 };
    const place = () => { const f = fit(r); Object.assign(panel.style, { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` }); };
    const save = () => setPrefs({ homePanel: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) } });
    requestAnimationFrame(() => { r = Prefs.homePanel ? { ...Prefs.homePanel } : centered(); place(); });
    const onResize = () => { if (!stage.isConnected) { window.removeEventListener('resize', onResize); return; } if (r.w) place(); };
    window.addEventListener('resize', onResize);
    const drag = (e: PointerEvent, el: HTMLElement, dir: string) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const x0 = e.clientX, y0 = e.clientY, r0 = fit(r);
      el.onpointermove = (ev) => {
        const dx = ev.clientX - x0, dy = ev.clientY - y0;
        if (dir === 'move') r = { ...r0, x: r0.x + dx, y: r0.y + dy };
        else {
          const n = { ...r0 };
          if (dir.includes('e')) n.w = r0.w + dx;
          if (dir.includes('s')) n.h = r0.h + dy;
          if (dir.includes('w')) { n.w = Math.max(560, r0.w - dx); n.x = r0.x + r0.w - n.w; }
          if (dir.includes('n')) { n.h = Math.max(360, r0.h - dy); n.y = r0.y + r0.h - n.h; }
          r = n;
        }
        place();
      };
      el.onpointerup = () => { el.onpointermove = null; r = fit(r); save(); };
    };
    head.onpointerdown = (e) => { if (!(e.target as HTMLElement).closest('button')) drag(e, head, 'move'); };
    head.ondblclick = (e) => { if (!(e.target as HTMLElement).closest('button')) { r = centered(); place(); setPrefs({ homePanel: null }); } };
    for (const dir of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
      const edge = h('div', { class: `home-edge home-${dir}` }) as HTMLElement;
      edge.onpointerdown = (e) => { e.stopPropagation(); drag(e, edge, dir); };
      panel.append(edge);
    }
  },
  /** What is left when the panel is closed. */
  buttons() {
    return h('div', { class: 'home-stage' }, h('div', { class: 'home-btns' },
      h('button', { class: 'btn primary home-btn', title: `New composition (${MODK}+N)`, onclick: () => { this.closed = false; this.draw(); } }, h('span', { html: icon('newDoc', 18) }), 'New Composition'),
      h('button', { class: 'btn home-btn', title: `Open a project, an SVG or a picture (${MODK}+O)`, onclick: () => void openFileDialog() }, h('span', { html: icon('folder', 18) }), 'Open')));
  },
};
