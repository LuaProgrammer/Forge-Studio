// The Home page: the start screen every app of the suite has (packages/controls/src/startscreen.ts) with VectorForge's pages:
// recent files, a new document (the same view as File › New) and the projects kept in the app. Shown at start (unless turned
// off), when the last document closes, and from the Home button at the start of the menu bar.
import { StartScreen, type StartRecent } from '@forge/controls/startscreen';
import { BRAND } from '../brand';
import { editedAgo, trashRecent, type RecentDoc } from '../io/recents';
import { native } from '@forge/desktop';
import { askYesNo } from './dialogs';
import { toast } from './dom';
import { contextMenu } from './ctxmenu';
import { newDocView, type DocSpecX, type FilesHooks } from './docdialog';
import { h } from './dom';
import { PREFS, setPrefs } from './prefs';

export interface StartHooks {
  /** The name a new document gets now (Untitled-n). */
  nextName: () => string;
  create: (spec: DocSpecX) => void;
  lastDoc: () => Partial<DocSpecX>;
  /** Recent files, the projects kept in the app, and opening them. */
  files: FilesHooks;
}

export class StartPage {
  readonly el = h('div', { class: 'home-page' });
  private screen: StartScreen;
  private view: ReturnType<typeof newDocView> | null = null;

  constructor(private hooks: StartHooks) {
    const f = hooks.files;
    const start = { label: 'New document', icon: 'plus', title: 'Pick a size, or set your own (Ctrl+N)', primary: true, run: () => this.screen.go('new') };
    const open = { label: 'Open…', icon: 'folder', title: 'Open a document, an SVG file or a picture (Ctrl+O)', run: () => f.openFile() };
    this.screen = new StartScreen({
      name: BRAND.name, logo: h('img', { src: './icons/favicon.svg', alt: '' }),
      memory: { get: () => PREFS.home, set: (home) => setPrefs({ home }) },
      first: () => (f.recent().length ? 'recent' : 'new'),
      pins: { get: () => PREFS.homePins ?? [], set: (homePins) => setPrefs({ homePins }) },
      atStart: { get: () => PREFS.startScreen !== false, set: (startScreen) => setPrefs({ startScreen }), title: `Off: ${BRAND.name} starts with the documents you had open` },
      keys: () => document.body.classList.contains('vf-home') && !document.querySelector('.modal-panel, .modal, .cm'),
      pages: [
        { id: 'recent', name: 'Recent', desc: 'Files you opened or made', icon: 'history', actions: () => [start, open], body: () => this.recent() },
        { id: 'new', name: 'New document', desc: 'Pick a size, or set your own', icon: 'newDoc', full: () => true, actions: () => [open], body: () => [this.newDoc()] },
        { id: 'projects', name: 'Projects', desc: 'Documents saved in the app', icon: 'docSetup', actions: () => [start, open], body: () => this.projects() },
      ],
    });
    this.el.append(this.screen.el);
  }

  /** Called when Home shows: everything fresh (a new name, the files opened since). */
  show() { this.view = null; this.screen.open(); }
  hide() { /* nothing running */ }

  private recent() {
    const s = this.screen, f = this.hooks.files, list = f.recent();
    if (!list.length) return [s.empty({ icon: 'history', title: 'No recent files yet', text: 'Files you open or make show up here.', action: { label: 'New document', title: 'Pick a size, or set your own', run: () => s.go('new') } })];
    const size = (r: RecentDoc) => `${Math.round(r.w)} × ${Math.round(r.h)}`;
    const card = (r: RecentDoc): StartRecent => {
      const open = !!f.isOpen?.(r), go = () => f.openRecent(r), forget = () => { f.removeRecent(r); requestAnimationFrame(() => s.draw()); };
      return {
        key: r.id, time: r.edited, name: r.name, sub: `${editedAgo(r.edited).replace(/^Edited /, '')} · ${size(r)}`, path: r.path, img: r.thumb || null, whole: true, badge: open ? 'Open' : undefined,
        title: `${r.name}${r.path ? `\n${r.path}` : ''}${open ? '\nAlready open: click to go to its tab' : ''}\nRight-click for more · Delete takes it off the list`, open: go, forget,
        menu: (x, y) => contextMenu(x, y, [{ head: r.name }, { label: open ? 'Go to its tab' : 'Open', icon: 'folder', run: go }, { label: s.pinned(r.id) ? 'Unpin' : 'Pin to the top', icon: 'pin', run: () => s.togglePin(r.id) }, null, { label: 'Remove from this list', icon: 'close', run: forget }, ...(r.path && native() ? [{ label: 'Move the file to the Recycle Bin…', icon: 'trash', run: () => askYesNo('Recycle Bin', `Move “${r.path}” to the Recycle Bin? It also leaves this list.`, 'Move to Recycle Bin', () => void trashRecent(r).then((ok) => { if (!ok) toast('The file could not be moved to the Recycle Bin'); s.draw(); })) }] : [])]),
      };
    };
    const r = list[0];
    return [s.banner({ img: r.thumb || null, kicker: f.isOpen?.(r) ? 'Open now' : 'Last document', name: r.name, sub: `${editedAgo(r.edited)} · ${r.path ?? size(r)}`, open: () => f.openRecent(r) }), ...s.recents(list.map(card))];
  }

  private newDoc() {
    this.view ??= newDocView('new', { name: this.hooks.nextName(), width: 512, height: 512, background: { color: '#ffffff', alpha: 0 }, ...this.hooks.lastDoc() } as DocSpecX, {
      variant: 'dialog', inPage: true, files: { ...this.hooks.files, recent: () => [] }, done: (spec) => this.hooks.create(spec),
    });
    return this.view.el;
  }

  private async projects() {
    const s = this.screen, f = this.hooks.files, list = await f.projects().catch(() => []);
    if (!list.length) return [s.empty({ icon: 'docSetup', title: 'No projects yet', text: 'Documents saved in the app (Ctrl+S) show up here.' })];
    return s.group('Projects', list.map((p) => s.card({ name: p.name, sub: `${editedAgo(p.modified).replace(/^Edited /, '')} · ${Math.max(1, Math.round(p.size / 1024))} KB`, title: `${p.name}: saved in the app`, icon: 'docSetup', open: () => f.openProject(p.name) })));
  }
}
