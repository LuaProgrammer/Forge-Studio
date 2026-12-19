import { Play } from '../anim/playback';
import { groupify } from '@forge/motion/core/groups';
import { Hist } from './history';
import { P, newProject, setProject } from '@forge/motion/core/model/project';
import { $, MODK, clamp, h, uid } from '@forge/motion/core/util';
import { Autosave } from '../io/persistence';
import { cancelNote, noteActive } from '../io/note-recent';
import { saveProject } from '../io/save';
import { forgetChanges, listRecents } from '../io/recents';
import { openRecent } from '../app/open';
import { runCmd } from '../app/commands';
import { setMode } from '../sheet/mode';
import { S } from '../state/app-state';
import { Builder } from '../tools/shape-builder';
import { TextEdit } from '../tools/text-edit';
import { newDialog } from '../ui/home/new-dialog';
import { icon } from '../ui/icons';
import { UI } from '../ui/ui';
import { closeChoice } from '@forge/controls/closechoice';
import { contextMenu } from '../ui/ctxmenu';
import { View } from '../view/viewport';


/* ================= documents (tabs) ================= */
export const VIEW_KEYS = ['t', 'sel', 'zoom', 'panX', 'panY', 'tlZoom', 'tlScroll', 'fitPending'];
const norm = (p?: string | null) => p?.replace(/\\/g, '/').toLowerCase();

export const Docs = {
  list: [] as any[], active: 0,
  /** The Home page is showing (the open documents stay in their tabs). */
  home: false,
  /** Called when Home shows or goes (set by the app). */
  onHome: (_shown: boolean) => {},
  /** Called after a composition comes to the front (linked library copies catch up). */
  onLoad: () => {},
  /** Called when a composition is started: made new or opened from a file (not when changing tabs). */
  onStart: () => {},
  cur() { return this.list[this.active]; },
  stash() { const d = this.cur(); if (!d) return; d.P = P; d.hist = { stack: Hist.stack, idx: Hist.idx }; d.view = {}; for (const k of VIEW_KEYS) d.view[k] = S[k]; },
  load(d) {
    setProject(d.P); Hist.stack = d.hist ? d.hist.stack : []; Hist.idx = d.hist ? d.hist.idx : -1; if (!Hist.stack.length) Hist.reset();
    if (d.view) for (const k of VIEW_KEYS) S[k] = d.view[k]; else { S.t = 0; S.sel = null; S.fitPending = true; S.tlZoom = null; S.tlScroll = 0; }
    if (S.tool === 'node' || S.tool === 'builder') S.tool = 'select'; if (typeof Builder !== 'undefined' && Builder.st) Builder.end();
    S.selSet = new Set(S.sel ? [S.sel] : []); S.selKeys.clear(); S.selVerts.clear(); S.pen = null; S.nodeEdit = null; S.textEdit = null;
    setTimeout(() => this.onLoad());
  },
  make(p, o: any = {}) { groupify(p); return { uid: o.uid || uid('D') + Math.random().toString(36).slice(2, 7), P: p, hist: null, view: null, fileName: o.fileName || null, filePath: o.filePath || null, savedSig: null as string | null }; },
  isPristine(d) { return !!d && !d.fileName && (d === this.cur() ? P : d.P).layers.length === 0 && (d === this.cur() ? Hist.stack.length <= 1 : !d.hist || d.hist.stack.length <= 1); },
  /** Stop what runs on the composition in front before it is put away. */
  settle() { if (S.playing) Play.stop(); TextEdit.finish(); },
  open(p, o: any = {}) {
    this.settle();
    if (!this.home) noteActive();
    this.stash();
    const d = this.make(p, o);
    // An untouched empty composition gives its tab to the new one.
    if (this.isPristine(this.cur())) this.list[this.active] = d; else { this.list.push(d); this.active = this.list.length - 1; }
    this.load(d); Hist.reset(); if (o.saved) d.savedSig = Hist.stack[0].s;
    S.fitPending = true; this.leaveHome(); Autosave.queue(); UI.refreshAll(); this.onStart();
    noteActive(600);
  },
  /** Bring tab i to the front (also from Home). */
  activate(i) {
    if (!this.list[i]) return;
    if (i === this.active) { if (this.home) { this.leaveHome(); UI.refreshAll(); } return; }
    this.settle();
    if (!this.home) noteActive();
    this.stash(); this.active = i; this.load(this.list[i]); this.leaveHome(); UI.refreshAll(); if (S.fitPending) View.fit(); Autosave.queue();
  },
  next(dir = 1) { if (this.list.length > 1) this.activate((this.active + dir + this.list.length) % this.list.length); },
  showHome() {
    if (this.home) return;
    this.settle();
    if (this.list.length) noteActive();
    if (S.mode !== 'animate') setMode('animate');
    this.home = true;
    this.tabs();
    this.onHome(true);
  },
  leaveHome() { if (!this.home) return; this.home = false; this.onHome(false); },
  /** The tab already holding this composition: the same id, or the same file on disk, or -1. */
  findOpen(o: { uid?: string | null; path?: string | null }) { return this.list.findIndex((d) => (!!o.uid && d.uid === o.uid) || (!!o.path && norm(d.filePath) === norm(o.path))); },
  /** Bring an already open composition to the front and blink its tab ("it was open all along"). */
  reveal(i) {
    if (!this.list[i]) return;
    this.activate(i);
    requestAnimationFrame(() => {
      const el = $('#doctabs')?.querySelectorAll('.dtab')[i] as HTMLElement | undefined;
      if (!el) return;
      el.classList.remove('blink'); void el.offsetWidth; el.classList.add('blink');
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      setTimeout(() => el.classList.remove('blink'), 1700);
    });
  },
  dirty(d) { const st = d === this.cur() ? Hist.stack[Hist.idx] : d.hist && d.hist.stack[d.hist.idx]; if (!st) return false; return d.savedSig ? st.s !== d.savedSig : (d === this.cur() ? P : d.P).layers.length > 0; },
  name(d) { return (d === this.cur() ? P : d.P).name; },
  /** Close a tab (asks first when it has unsaved changes). Closing the last one goes back to Home. */
  async close(i) {
    const d = this.list[i]; if (!d) return false;
    let discard = false;
    if (this.dirty(d)) {
      const choice = await closeChoice({ name: this.name(d), what: 'composition' });
      if (!choice) return false;
      i = this.list.indexOf(d); if (i < 0) return false;
      if (choice === 'save') {
        // Saving works on the composition in front.
        if (i !== this.active || this.home) this.activate(i);
        await saveProject();
        if (this.dirty(d)) return false; // the save window was cancelled, or it failed
        i = this.list.indexOf(d); if (i < 0) return false;
      }
      // 'keep' = the app keeps the latest changes (Recents) and the file isn't touched.
      discard = choice === 'discard';
    }
    const front = d === this.cur();
    // Thrown away: nothing of these changes is kept (Recents goes back to the opened or saved version).
    if (discard) { cancelNote(); void forgetChanges(d.uid); }
    if (front) { this.settle(); if (!this.home && !discard) noteActive(); }
    this.stash(); this.list.splice(i, 1);
    if (!this.list.length) {
      // Nothing open: an empty composition is kept out of sight, and Home shows.
      this.active = 0; setProject(newProject()); Hist.reset(); S.sel = null; S.selSet = new Set(); S.selKeys.clear();
      this.home = false; this.showHome(); UI.refreshAll();
    } else if (front) {
      this.active = Math.min(i, this.list.length - 1); this.load(this.list[this.active]); UI.refreshAll();
    } else {
      if (i < this.active) this.active--;
      this.active = clamp(this.active, 0, this.list.length - 1);
      this.tabs();
    }
    Autosave.queue();
    return true;
  },
  async closeAll(keep?: any) { for (const d of [...this.list].reverse()) if (d !== keep) await this.close(this.list.indexOf(d)); },
  markSaved(path: string, name: string) { const d = this.cur(); if (!d) return; d.savedSig = Hist.stack[Hist.idx].s; d.fileName = name; d.filePath = path; this.tabs(); Autosave.queue(); },
  tabs() {
    const host = $('#doctabs'); if (!host) return; host.innerHTML = '';
    this.list.forEach((d, i) => {
      const p = i === this.active ? P : d.P;
      const x = h('div', { class: 'x', title: 'Close', html: icon('x', 10) });
      x.onclick = e => { e.stopPropagation(); void this.close(i); };
      const t = h('div', { class: 'dtab' + (i === this.active && !this.home ? ' on' : ''), title: (d.filePath || d.fileName || p.name) + ` · ${p.w}×${p.h}` }, h('span', null, p.name + (this.dirty(d) ? '*' : '')), x);
      t.onclick = () => this.activate(i);
      t.onauxclick = e => { if (e.button === 1) void this.close(i); };
      t.oncontextmenu = (e) => {
        e.preventDefault();
        contextMenu(e.clientX, e.clientY, [{ head: p.name },
          { label: 'Save', icon: 'download', run: () => { this.activate(this.list.indexOf(d)); void saveProject(); } },
          null,
          { label: 'Close', icon: 'close', run: () => void this.close(this.list.indexOf(d)) },
          { label: 'Close Others', disabled: this.list.length < 2, run: () => void this.closeAll(d) }]);
      };
      host.append(t);
    });
    const plus = h('div', { class: 'dtab add', title: 'New composition (' + MODK + '+N) · right-click for more', html: icon('plus', 12), onclick: () => newDialog() });
    plus.oncontextmenu = (e) => { e.preventDefault(); this.stripMenu(e.clientX, e.clientY); };
    host.append(plus);
    host.oncontextmenu = (e) => { if (e.target === host) { e.preventDefault(); this.stripMenu(e.clientX, e.clientY); } };
  },
  /** The tab strip's menu (the + button, the empty strip, the Home button): new, open, and every tab at once. */
  stripMenu(x: number, y: number) {
    const n = this.list.length, recents = listRecents().slice(0, 12);
    contextMenu(x, y, [
      { label: 'New Composition…', icon: 'newDoc', key: MODK + '+N', run: () => newDialog() },
      { label: 'Open…', icon: 'folder', key: MODK + '+O', run: () => runCmd('file.open') },
      { label: 'Open Recent', icon: 'undo', disabled: !recents.length, sub: recents.map((r) => ({ label: r.name, run: () => void openRecent(r) })) },
      { label: 'Home', icon: 'home', run: () => this.showHome() },
      null,
      { label: 'Next Document', disabled: n < 2, run: () => this.next(1) },
      { label: 'Previous Document', disabled: n < 2, run: () => this.next(-1) },
      { label: 'Go to', icon: 'docSetup', disabled: !n, sub: this.list.map((d, i) => ({ label: this.name(d), check: i === this.active && !this.home, run: () => this.activate(i) })) },
      null,
      { label: 'Close All', icon: 'close', disabled: !n, run: () => void this.closeAll() },
    ]);
  },
};
