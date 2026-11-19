import type { Editor } from '../core/editor';
import type { DocState } from '../core/model/store';
import type { VDocument } from '../core/model/types';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { askYesNo } from './dialogs';

interface View { zoom: number; panX: number; panY: number }
interface Tab { key: number; state: DocState | null; view: View | null; dirty: boolean }

/**
 * Document tabs (Illustrator): every open document keeps its own history, selection and view. The store holds the
 * active one; the others are parked here. "+" at the end of the strip opens the New Document dialog.
 */
export class Documents {
  readonly el: HTMLDivElement;
  private tabs: Tab[] = [];
  private active = 0;
  private quiet = false;
  private serial = 0;
  onNew: () => void = () => {};
  onSwitched: () => void = () => {};
  /** The Home tab (start page) was shown or hidden. */
  onHome: (shown: boolean) => void = () => {};
  /** About to leave the active document (switching, closing, going Home): the app notes it in Recents. */
  onLeave: () => void = () => {};
  /** The start page is showing (the Home tab, always first in the strip). */
  home = false;
  /** Ask before closing a document with unsaved changes. */
  confirmClose: (name: string, go: () => void) => void = (name, go) => askYesNo('Close document', `Close “${name}” without saving? Its changes will be lost.`, 'Close without saving', go);

  constructor(private ed: Editor) {
    this.el = h('div', { class: 'doc-tabs' });
    const s = ed.store;
    s.on('history', () => { if (!this.quiet && this.cur && !this.cur.dirty) { this.cur.dirty = true; this.render(); } });
    s.on('view', () => this.label());
    s.onFrame('change', () => this.label());
  }

  get count() { return this.tabs.length; }
  /** Show the Home tab (the open documents stay in their tabs). */
  showHome() { if (this.home) return; if (this.tabs.length) this.onLeave(); this.home = true; this.render(); this.onHome(true); }
  private leaveHome() { if (!this.home) return; this.home = false; this.onHome(false); }
  /** The tab holding a document with this uid, or -1. */
  find(uid: string) { return this.tabs.findIndex((_, i) => (i === this.active ? this.ed.store.doc : this.tabs[i].state?.doc)?.uid === uid); }
  get index() { return this.active; }
  private get cur(): Tab | undefined { return this.tabs[this.active]; }

  /** Put the live document (in the store) back into its tab. */
  private park() {
    const t = this.cur;
    if (!t) return;
    const vp = this.ed.viewport;
    t.state = this.ed.store.getState();
    t.view = { zoom: vp.zoom, panX: vp.panX, panY: vp.panY };
  }

  /** Open a document in a new tab and show it. */
  open(doc: VDocument, opts: { dirty?: boolean } = {}) {
    doc.uid ??= `doc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    if (this.tabs.length) { this.onLeave(); this.park(); }
    this.tabs.push({ key: ++this.serial, state: null, view: null, dirty: !!opts.dirty });
    this.active = this.tabs.length - 1;
    this.quiet = true;
    this.ed.store.load(doc);
    this.quiet = false;
    this.leaveHome();
    this.render();
    this.onSwitched();
  }

  /** Replace the active tab's document (File › Open into an untouched empty tab). */
  replaceActive(doc: VDocument) {
    doc.uid ??= `doc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    this.quiet = true;
    this.ed.store.load(doc);
    this.quiet = false;
    if (this.cur) { this.cur.dirty = false; this.cur.view = null; }
    this.leaveHome();
    this.render();
    this.onSwitched();
  }

  /** True when the active tab is a fresh, unedited document (opening a file can reuse it). */
  activeIsPristine() {
    const t = this.cur, d = this.ed.store.doc;
    return !!t && !t.dirty && !this.ed.store.canUndo() && Object.keys(d.nodes).length <= 1;
  }

  switchTo(i: number) {
    if (i === this.active && this.home && this.tabs[i]) { this.leaveHome(); this.render(); this.onSwitched(); return; }
    if (i === this.active || !this.tabs[i]) return;
    if (!this.home) this.onLeave();
    this.park();
    this.active = i;
    const t = this.cur!;
    this.quiet = true;
    this.ed.store.setState(t.state!);
    this.quiet = false;
    t.state = null;
    this.restoreView(t);
    this.leaveHome();
    this.render();
    this.onSwitched();
  }

  private restoreView(t: Tab) {
    if (!t.view) return;
    const vp = this.ed.viewport;
    vp.zoom = t.view.zoom; vp.panX = t.view.panX; vp.panY = t.view.panY;
    this.ed.store.emit('view');
    this.ed.requestRender();
  }

  next(dir = 1) { if (this.tabs.length > 1) this.switchTo((this.active + dir + this.tabs.length) % this.tabs.length); }

  /** Close a tab (asks first when it has unsaved changes). Closing the last one goes back to the Home tab. */
  close(i = this.active, blank?: () => VDocument): boolean {
    const t = this.tabs[i];
    if (!t) return false;
    const name = i === this.active ? this.ed.store.doc.name : t.state!.doc.name;
    if (t.dirty) { this.confirmClose(name, () => { t.dirty = false; this.close(this.tabs.indexOf(t), blank); }); return false; }
    if (i !== this.active) {
      this.tabs.splice(i, 1);
      if (i < this.active) this.active--;
      this.render();
      return true;
    }
    if (this.tabs.length === 1) {
      this.onLeave();
      this.tabs = [];
      this.active = 0;
      // Nothing open: the store keeps an empty document out of sight, and Home shows.
      this.quiet = true;
      if (blank) this.ed.store.load(blank());
      this.quiet = false;
      this.home = false;
      this.showHome();
      return true;
    }
    if (i === this.active) this.onLeave();
    this.tabs.splice(i, 1);
    const to = Math.min(i, this.tabs.length - 1);
    this.active = to;
    const nt = this.tabs[to];
    this.quiet = true;
    this.ed.store.setState(nt.state!);
    this.quiet = false;
    nt.state = null;
    this.restoreView(nt);
    this.render();
    this.onSwitched();
    return true;
  }

  markClean() { if (this.cur) { this.cur.dirty = false; this.render(); } }
  isDirty(i = this.active) { return !!this.tabs[i]?.dirty; }
  anyDirty() { return this.tabs.some((t) => t.dirty); }

  /** Every open document in tab order (for the session autosave). */
  docs(): VDocument[] { return this.tabs.map((t, i) => (i === this.active ? this.ed.store.doc : t.state!.doc)); }

  private title(i: number) {
    const t = this.tabs[i];
    const doc = i === this.active ? this.ed.store.doc : t.state!.doc;
    const zoom = i === this.active ? this.ed.viewport.zoom : t.view?.zoom ?? 1;
    const mode = this.ed.outlineMode && i === this.active ? 'Outline' : 'Preview';
    return `${doc.name}${t.dirty ? '*' : ''} @ ${Math.round(zoom * 100)}% (RGB/${mode})`;
  }

  /** Refresh just the labels (zoom changes). */
  label() {
    this.el.querySelectorAll<HTMLElement>('.doc-tab').forEach((el, i) => { const s = el.querySelector('span'); if (s && this.tabs[i]) s.textContent = this.title(i); });
  }

  render() {
    const homeTab = h('button', { class: `doc-home${this.home ? ' active' : ''}`, title: 'Home: recent files, new and open' }, svgIcon(ICONS.home, 14));
    homeTab.onclick = () => this.showHome();
    const tabs = this.tabs.map((_, i) => {
      const x = h('button', { class: 'doc-x', title: 'Close (Ctrl+W)' }, svgIcon(ICONS.close, 10));
      x.onclick = (e) => { e.stopPropagation(); this.close(i, () => this.blank()); };
      const el = h('div', { class: `doc-tab${i === this.active && !this.home ? ' active' : ''}`, title: this.title(i) }, h('span', {}, this.title(i)), x);
      el.onpointerdown = (e) => { if (e.button === 0 && !(e.target as HTMLElement).closest('.doc-x')) this.switchTo(i); };
      el.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); this.close(i, () => this.blank()); } };
      return el;
    });
    const plus = h('button', { class: 'doc-new', title: 'New document (Ctrl+N)' }, svgIcon(ICONS.plus, 12));
    plus.onclick = () => this.onNew();
    this.el.replaceChildren(homeTab, ...tabs, plus);
  }

  /** Factory for the document left behind when the last tab closes (set by the app). */
  blank: () => VDocument = () => { throw new Error('no blank factory'); };
}
