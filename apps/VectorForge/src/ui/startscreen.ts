// The Home page: an empty space with the New Document panel open in the middle (the same view as File › New: size
// presets, Saved presets, details, Create). Close the panel and only two buttons are left where it was: New File
// (opens the panel again) and Open (documents, SVG files and pictures). Shown at start (unless turned off), when the
// last document closes, and from the Home button at the start of the menu bar.
import type { RecentDoc } from '../io/recents';
import { newDocView, type DocSpecX } from './docdialog';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';

export interface StartHooks {
  /** The name a new document gets now (Untitled-n). */
  nextName: () => string;
  create: (spec: DocSpecX) => void;
  openProject: (name: string) => void;
  openFile: () => void;
  openRecent: (r: RecentDoc) => void;
  lastDoc: () => Partial<DocSpecX>;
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
      done: (spec) => this.hooks.create(spec),
      close: () => { this.closed = true; this.draw(); },
    });
    const x = h('button', { class: 'dock-menu', title: 'Close' }, svgIcon(ICONS.close, 10));
    x.onclick = () => { this.closed = true; this.draw(); };
    const panel = h('div', { class: 'home-panel' },
      h('header', { class: 'fp-head' }, h('div', { class: 'dock-tabs' }, h('span', { class: 'dock-tab active' }, 'New Document')), h('div', { class: 'head-btns' }, x)),
      h('div', { class: 'home-panel-body' }, this.view.el));
    this.el.replaceChildren(h('div', { class: 'home-stage' }, panel));
  }

  /** What is left when the panel is closed: New File (the panel again) and Open. */
  private buttons() {
    const nf = h('button', { class: 'btn home-btn', title: 'New document (Ctrl+N)' }, svgIcon(ICONS.newDoc, 18), h('span', {}, 'New File'));
    nf.onclick = () => { this.closed = false; this.draw(); };
    const op = h('button', { class: 'btn home-btn', title: 'Open a document, an SVG file or a picture (Ctrl+O)' }, svgIcon(ICONS.folder, 18), h('span', {}, 'Open'));
    op.onclick = () => this.hooks.openFile();
    return h('div', { class: 'home-stage' }, h('div', { class: 'home-btns' }, nf, op));
  }
}
