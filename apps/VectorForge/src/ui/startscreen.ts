// The Home page: an empty space with the New Document panel open in the middle (the same view as File › New: size
// presets, Saved presets, details, Create). Close the panel and only two buttons are left where it was: New File
// (opens the panel again) and Open (documents, SVG files and pictures). Shown at start (unless turned off), when the
// last document closes, and from the Home button at the start of the menu bar.
import type { RecentDoc } from '../io/recents';
import { newDocView, type DocSpecX, type FilesHooks } from './docdialog';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { PREFS, setPrefs } from './prefs';

export interface StartHooks {
  /** The name a new document gets now (Untitled-n). */
  nextName: () => string;
  create: (spec: DocSpecX) => void;
  openProject: (name: string) => void;
  openFile: () => void;
  openRecent: (r: RecentDoc) => void;
  lastDoc: () => Partial<DocSpecX>;
  /** Recent files and projects (the Recent tab). */
  files?: FilesHooks;
}

export class StartPage {
  readonly el: HTMLDivElement;
  private view: ReturnType<typeof newDocView> | null = null;
  /** The panel was closed this time Home showed: the two buttons instead. */
  private closed = false;

  constructor(private hooks: StartHooks) {
    this.el = h('div', { class: 'home-page' });
  }

  /** Called when Home shows: the New Document panel, fresh (new name), open again. */
  show() { this.closed = false; this.draw(); }
  hide() { /* nothing running */ }

  private draw() {
    if (this.closed) { this.el.replaceChildren(this.buttons()); return; }
    const last = this.hooks.lastDoc();
    this.view = newDocView('new', { name: this.hooks.nextName(), width: 512, height: 512, background: { color: '#ffffff', alpha: 0 }, ...last } as DocSpecX, {
      variant: 'dialog',
      files: this.hooks.files,
      done: (spec) => this.hooks.create(spec),
      close: () => { this.closed = true; this.draw(); },
    });
    const x = h('button', { class: 'dock-menu', title: 'Close' }, svgIcon(ICONS.close, 10));
    x.onclick = () => { this.closed = true; this.draw(); };
    const head = h('header', { class: 'fp-head' }, h('div', { class: 'dock-tabs' }, h('span', { class: 'dock-tab active' }, 'New Document')), h('div', { class: 'head-btns' }, x));
    const panel = h('div', { class: 'home-panel' }, head, h('div', { class: 'home-panel-body' }, this.view.el));
    const stage = h('div', { class: 'home-stage free' }, panel);
    this.el.replaceChildren(stage);
    this.movable(stage, panel, head);
  }

  /**
   * The panel moves by its header and is resized from any edge or corner, like a window (it can't be docked); where
   * it was and how big it was are remembered. Double-click the header to center it again.
   */
  private movable(stage: HTMLElement, panel: HTMLElement, head: HTMLElement) {
    type R = { x: number; y: number; w: number; h: number };
    const fit = (r: R): R => {
      const sw = stage.clientWidth, sh = stage.clientHeight;
      const w = Math.max(560, Math.min(sw - 16, r.w)), hh = Math.max(360, Math.min(sh - 16, r.h));
      return { w, h: hh, x: Math.max(8, Math.min(sw - w - 8, r.x)), y: Math.max(8, Math.min(sh - hh - 8, r.y)) };
    };
    const centered = (): R => { const w = Math.min(900, stage.clientWidth - 48), hh = Math.min(580, stage.clientHeight - 48); return { w, h: hh, x: (stage.clientWidth - w) / 2, y: (stage.clientHeight - hh) / 2 }; };
    let r: R;
    const place = () => { r = fit(r); Object.assign(panel.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` }); };
    const save = () => setPrefs({ homePanel: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) } });
    requestAnimationFrame(() => { r = PREFS.homePanel ? { ...PREFS.homePanel } : centered(); place(); });
    const onResize = () => { if (!stage.isConnected) { window.removeEventListener('resize', onResize); return; } if (r!) place(); };
    window.addEventListener('resize', onResize);
    const drag = (e: PointerEvent, el: HTMLElement, dir: string) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const x0 = e.clientX, y0 = e.clientY, r0 = { ...r };
      panel.classList.add('moving');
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
      el.onpointerup = () => { el.onpointermove = null; panel.classList.remove('moving'); save(); };
    };
    head.onpointerdown = (e) => { if (!(e.target as HTMLElement).closest('button')) drag(e, head, 'move'); };
    head.ondblclick = (e) => { if (!(e.target as HTMLElement).closest('button')) { r = centered(); place(); setPrefs({ homePanel: undefined }); } };
    for (const dir of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
      const ed = h('div', { class: `fp-edge fp-${dir}` });
      ed.onpointerdown = (e) => { e.stopPropagation(); drag(e, ed, dir); };
      panel.append(ed);
    }
  }

  /** What is left when the panel is closed: New File (the panel again) and Open. */
  private buttons() {
    const nf = h('button', { class: 'btn pill primary home-btn', title: 'New document (Ctrl+N)' }, svgIcon(ICONS.newDoc, 18), h('span', {}, 'New File'));
    nf.onclick = () => { this.closed = false; this.draw(); };
    const op = h('button', { class: 'btn pill home-btn', title: 'Open a document, an SVG file or a picture (Ctrl+O)' }, svgIcon(ICONS.folder, 18), h('span', {}, 'Open'));
    op.onclick = () => this.hooks.openFile();
    return h('div', { class: 'home-stage' }, h('div', { class: 'home-btns' }, nf, op));
  }
}
