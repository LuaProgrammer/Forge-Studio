import type { Editor } from '../core/editor';
import { packState, unpackState, type DocState, type PackedState } from '@forge/drawing/model/store';
import type { VDocument } from '@forge/drawing/model/types';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { closeChoice } from '@forge/controls/closechoice';
import { contextMenu } from './ctxmenu';
import { PREFS } from './prefs';

interface View { zoom: number; panX: number; panY: number }
/**
 * A tab. The one in front lives in the store; a tab behind it is parked as its state (`state`) or, unloaded, packed
 * into a string (`packed`) with just its name and uid kept (`meta`) — SurfacePaint's way: only the document you work
 * on is loaded, the others cost a string each and load again when you click them.
 */
interface Tab { key: number; state: DocState | null; packed: PackedState | null; meta: { name: string; uid?: string; path?: string }; view: View | null; dirty: boolean }
/** Unload the tabs that aren't in front (Preferences › Files; on unless turned off). */
const unloadBehind = () => PREFS.unloadTabs !== false;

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
  /** A document is being closed without saving: what it was is not noted anywhere (`onLeave` skips it). */
  discarding = false;
  /** A document was closed without saving (its uid): the app puts Recents back as it was. */
  onDiscard: (uid: string) => void = () => {};
  /** The start page is showing (the Home tab, always first in the strip). */
  home = false;
  /** Ask before closing a document with unsaved changes. */
  /** Save the document in front (the app's Save): true when it is saved now (not when the save window was cancelled). */
  saveActive: () => Promise<boolean> = async () => false;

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
  find(uid: string) { return this.tabs.findIndex((t, i) => (this.live(i) ? this.ed.store.doc.uid : t.meta.uid) === uid); }
  /** The tab already holding this document: the same uid, or the same file on disk (opened twice), or -1. */
  findOpen(o: { uid?: string; path?: string }) {
    const norm = (p?: string) => p?.replace(/\\/g, '/').toLowerCase();
    const path = norm(o.path);
    return this.tabs.findIndex((t, i) => {
      const m = this.live(i) ? { uid: this.ed.store.doc.uid, path: this.ed.store.doc.filePath } : t.meta;
      return (!!o.uid && m.uid === o.uid) || (!!path && norm(m.path) === path);
    });
  }
  /** Bring an already open document to the front and blink its tab ("it was open all along"). */
  reveal(i: number) {
    if (!this.tabs[i]) return;
    this.switchTo(i);
    requestAnimationFrame(() => {
      const el = this.el.querySelectorAll<HTMLElement>('.doc-tab')[i];
      if (!el) return;
      el.classList.remove('blink');
      void el.offsetWidth;
      el.classList.add('blink');
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      setTimeout(() => el.classList.remove('blink'), 1700);
    });
  }
  /** Is tab i the one in the store right now? */
  private live(i: number) { const t = this.tabs[i]; return i === this.active && !!t && !t.packed && !t.state; }
  get index() { return this.active; }
  private get cur(): Tab | undefined { return this.tabs[this.active]; }

  /** Put the live document (in the store) back into its tab: packed (unloaded) unless that's turned off. */
  private park(pack = unloadBehind()) {
    const t = this.cur;
    if (!t || t.packed) return;
    const vp = this.ed.viewport;
    const st = this.ed.store.getState();
    t.meta = { name: st.doc.name, uid: st.doc.uid, path: st.doc.filePath };
    t.view = { zoom: vp.zoom, panX: vp.panX, panY: vp.panY };
    if (pack) { t.packed = packState(st); t.state = null; } else t.state = st;
  }
  /** A tab's state to bring to the front (unpacked when it was unloaded). */
  private take(t: Tab): DocState {
    const st = t.state ?? unpackState(t.packed!);
    t.state = null; t.packed = null;
    return st;
  }
  /** Bring a parked tab's state into the store. */
  private bring(t: Tab) {
    const st = this.take(t);
    this.quiet = true;
    this.ed.store.setState(st);
    this.quiet = false;
    this.ed.renderer.forgetOthers(st.doc.assets);
    this.restoreView(t);
  }
  /** Is this tab unloaded (packed away until it's clicked)? */
  isUnloaded(i: number) { return !!this.tabs[i]?.packed; }
  /** Unload a tab from memory. The one in front: Home shows (click the tab to load it again). */
  unload(i: number) {
    const t = this.tabs[i];
    if (!t || t.packed) return;
    if (i !== this.active) { if (t.state) { t.packed = packState(t.state); t.state = null; } this.render(); return; }
    if (!this.home) this.onLeave();
    this.park(true);
    // The store keeps an empty document out of sight meanwhile.
    this.quiet = true;
    this.ed.store.load(this.blank());
    this.quiet = false;
    this.ed.renderer.forgetOthers({});
    this.home = false;
    this.showHome();
  }
  /** Load a tab again (from its packed state): it comes to the front, with its history and view. */
  reload(i: number) {
    const t = this.tabs[i];
    if (!t) return;
    if (i === this.active && !t.packed && !t.state) {
      // The one in front: through a pack and back (drops every cache built for it).
      this.park(true);
      this.bring(t);
      this.leaveHome(); this.render(); this.onSwitched();
      return;
    }
    this.switchTo(i);
  }

  /** Open a document in a new tab and show it. */
  open(doc: VDocument, opts: { dirty?: boolean } = {}) {
    doc.uid ??= `doc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    if (this.tabs.length && this.live(this.active)) { this.onLeave(); this.park(); }
    this.tabs.push({ key: ++this.serial, state: null, packed: null, meta: { name: doc.name, uid: doc.uid, path: doc.filePath }, view: null, dirty: !!opts.dirty });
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
    if (this.cur) { this.cur.dirty = false; this.cur.view = null; this.cur.meta = { name: doc.name, uid: doc.uid, path: doc.filePath }; }
    this.leaveHome();
    this.render();
    this.onSwitched();
  }

  /** The active tab has changes that aren't saved. */
  activeDirty() { return !!this.cur?.dirty; }
  /** True when the active tab is a fresh, unedited document (opening a file can reuse it). */
  activeIsPristine() {
    const t = this.cur, d = this.ed.store.doc;
    return !!t && this.live(this.active) && !t.dirty && !this.ed.store.canUndo() && Object.keys(d.nodes).length <= 1;
  }

  switchTo(i: number) {
    if (i === this.active && this.tabs[i] && !this.live(i)) { this.bring(this.tabs[i]); this.leaveHome(); this.render(); this.onSwitched(); return; }
    if (i === this.active && this.home && this.tabs[i]) { this.leaveHome(); this.render(); this.onSwitched(); return; }
    if (i === this.active || !this.tabs[i]) return;
    if (!this.home) this.onLeave();
    if (this.live(this.active)) this.park();
    this.active = i;
    this.bring(this.cur!);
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
    const name = this.live(i) ? this.ed.store.doc.name : t.meta.name;
    if (t.dirty) {
      void closeChoice({ name, what: 'document' }).then(async (choice) => {
        if (!choice || !this.tabs.includes(t)) return;
        const uid = this.live(this.tabs.indexOf(t)) ? this.ed.store.doc.uid : t.meta.uid;
        if (choice === 'save') {
          // Saving works on the document in front.
          if (this.tabs.indexOf(t) !== this.active || this.home) this.switchTo(this.tabs.indexOf(t));
          if (!(await this.saveActive()) || !this.tabs.includes(t)) return;
          t.dirty = false; this.close(this.tabs.indexOf(t), blank);
        } else if (choice === 'keep') {
          // The app keeps the latest changes (Recents), the file isn't touched.
          t.dirty = false; this.close(this.tabs.indexOf(t), blank);
        } else {
          // Thrown away: nothing of these changes is kept (Recents goes back to the opened or saved version).
          t.dirty = false; this.discarding = true;
          try { this.close(this.tabs.indexOf(t), blank); } finally { this.discarding = false; }
          if (uid) this.onDiscard(uid);
        }
      });
      return false;
    }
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
    this.bring(this.tabs[to]);
    this.leaveHome();
    this.render();
    this.onSwitched();
    return true;
  }

  markClean() { if (this.cur) { this.cur.dirty = false; this.render(); } }
  isDirty(i = this.active) { return !!this.tabs[i]?.dirty; }
  anyDirty() { return this.tabs.some((t) => t.dirty); }

  /** Every open document in tab order (for the session autosave). */
  docs(): VDocument[] { return this.tabs.map((t, i) => (this.live(i) ? this.ed.store.doc : t.state ? t.state.doc : JSON.parse(t.packed!.doc) as VDocument)); }
  /** The same as JSON text, without unpacking unloaded tabs (the session autosave). */
  docsJSON(): string[] { return this.tabs.map((t, i) => (this.live(i) ? JSON.stringify(this.ed.store.doc) : t.state ? JSON.stringify(t.state.doc) : t.packed!.doc)); }

  private title(i: number) {
    const t = this.tabs[i];
    const name = this.live(i) ? this.ed.store.doc.name : t.meta.name;
    const zoom = this.live(i) ? this.ed.viewport.zoom : t.view?.zoom ?? 1;
    const mode = this.ed.outlineMode && this.live(i) ? 'Outline' : 'Preview';
    return `${name}${t.dirty ? '*' : ''} @ ${Math.round(zoom * 100)}% (RGB/${mode})`;
  }

  /** Refresh just the labels (zoom changes). */
  label() {
    this.el.querySelectorAll<HTMLElement>('.doc-tab').forEach((el, i) => { const s = el.querySelector('span'); if (s && this.tabs[i]) s.textContent = this.title(i); });
  }

  render() {
    // Home lives at the start of the menu bar (the app keeps its button lit while Home shows).
    document.querySelector('.mb-home')?.classList.toggle('active', this.home);
    const tabs = this.tabs.map((_, i) => {
      const x = h('button', { class: 'doc-x', title: 'Close' }, svgIcon(ICONS.close, 10));
      x.onclick = (e) => { e.stopPropagation(); this.close(i, () => this.blank()); };
      const off = !!this.tabs[i].packed;
      const el = h('div', { class: `doc-tab${i === this.active && !this.home ? ' active' : ''}${off ? ' unloaded' : ''}`, title: off ? `${this.title(i)}\nUnloaded from memory: click to load it` : this.title(i) }, h('span', {}, this.title(i)), x);
      el.onpointerdown = (e) => { if (e.button === 0 && !(e.target as HTMLElement).closest('.doc-x')) this.switchTo(i); };
      el.oncontextmenu = (e) => {
        e.preventDefault();
        const t = this.tabs[i];
        contextMenu(e.clientX, e.clientY, [{ head: this.live(i) ? this.ed.store.doc.name : t.meta.name },
          { label: t.packed ? 'Load' : 'Reload', icon: 'undo', run: () => this.reload(i) },
          { label: 'Unload from memory', icon: 'download', disabled: !!t.packed, run: () => this.unload(i) },
          null,
          { label: 'Close', icon: 'close', run: () => this.close(i, () => this.blank()) },
          { label: 'Close Others', disabled: this.tabs.length < 2, run: () => { for (const o of [...this.tabs]) if (o !== t) this.close(this.tabs.indexOf(o), () => this.blank()); } }]);
      };
      el.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); this.close(i, () => this.blank()); } };
      return el;
    });
    const plus = h('button', { class: 'doc-new', title: 'New document (Ctrl+N) · right-click for more' }, svgIcon(ICONS.plus, 12));
    plus.onclick = () => this.onNew();
    plus.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); this.stripMenu(e.clientX, e.clientY); };
    // The empty part of the strip has the same menu.
    this.el.oncontextmenu = (e) => { if (e.target === this.el) { e.preventDefault(); this.stripMenu(e.clientX, e.clientY); } };
    this.el.replaceChildren(...tabs, plus);
  }

  /** Open a file (set by the app). */
  onOpen: () => void = () => {};
  /** Recent files to reopen (set by the app). */
  recent: () => { label: string; run: () => void }[] = () => [];
  /** The tab strip's menu (the + button, the empty strip): new, open, and every tab at once. */
  stripMenu(x: number, y: number) {
    const n = this.tabs.length;
    contextMenu(x, y, [
      { label: 'New Document…', icon: 'newDoc', key: 'Ctrl+N', run: () => this.onNew() },
      { label: 'Open…', icon: 'folder', key: 'Ctrl+O', run: () => this.onOpen() },
      { label: 'Open Recent', icon: 'undo', disabled: !this.recent().length, sub: this.recent().slice(0, 12).map((r) => ({ label: r.label, run: r.run })) },
      { label: 'Home', icon: 'home', run: () => this.showHome() },
      null,
      { label: 'Next Document', disabled: n < 2, run: () => this.next(1) },
      { label: 'Previous Document', disabled: n < 2, run: () => this.next(-1) },
      { label: 'Go to', icon: 'docSetup', disabled: !n, sub: this.tabs.map((t, i) => ({ label: this.live(i) ? this.ed.store.doc.name : t.meta.name, check: i === this.active && !this.home, run: () => this.switchTo(i) })) },
      null,
      { label: 'Unload Background Tabs', icon: 'download', disabled: !this.tabs.some((t, i) => !this.live(i) && !t.packed), run: () => { this.tabs.forEach((t, i) => { if (!this.live(i) && !t.packed) this.unload(i); }); } },
      { label: 'Close All', icon: 'close', disabled: !n, run: () => { for (const t of [...this.tabs].reverse()) this.close(this.tabs.indexOf(t), () => this.blank()); } },
    ]);
  }

  /** Factory for the document left behind when the last tab closes (set by the app). */
  blank: () => VDocument = () => { throw new Error('no blank factory'); };
}
