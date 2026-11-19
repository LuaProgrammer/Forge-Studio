// The Home tab: the New Document view (Illustrator's), full size. Its Recent tab shows the files you opened or made
// with their thumbnails and when they were last edited; Projects lists the app's own storage; the other tabs are
// size presets with Preset Details on the right (Create makes the document). Shown at start (unless turned off),
// when the last document closes, and from the house tab.
import { listProjects } from '../io/project';
import { listRecents, onRecents, removeRecent, type RecentDoc } from '../io/recents';
import { newDocView, type DocSpecX } from './docdialog';
import { h } from './dom';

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

  constructor(private hooks: StartHooks) {
    this.el = h('div', { class: 'home-page' });
    onRecents(() => { if (this.el.isConnected) this.view?.refresh(); });
  }

  /** Called when the Home tab shows: a fresh view (new name, current recents). */
  show() {
    const last = this.hooks.lastDoc();
    this.view = newDocView('new', { name: this.hooks.nextName(), width: 512, height: 512, background: { color: '#ffffff', alpha: 0 }, ...last } as DocSpecX, {
      variant: 'page',
      done: (spec) => this.hooks.create(spec),
      files: {
        recent: listRecents,
        openRecent: (r) => this.hooks.openRecent(r),
        removeRecent: (r) => void removeRecent(r.id),
        projects: listProjects,
        openProject: (n) => this.hooks.openProject(n),
        openFile: () => this.hooks.openFile(),
      },
    });
    this.el.replaceChildren(this.view.el);
  }
  hide() { /* nothing running */ }
}
