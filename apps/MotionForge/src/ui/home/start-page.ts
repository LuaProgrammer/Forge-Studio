// The Home page: the start screen every app of the suite has (packages/controls/src/startscreen.ts) with MotionForge's pages:
// recent files, a new composition (the same view as File › New), the projects kept in the app, and the demos. It shows at
// start (unless turned off), when the last composition closes, and from the Home button before the menu bar.
import { StartScreen, type StartRecent } from '@forge/controls/startscreen';
import { openFileDialog, openRecent, openStoredProject } from '../../app/open';
import { BRAND } from '../../brand';
import { Docs } from '../../core/documents';
import { MODK, fmtNum, h } from '@forge/motion/core/util';
import { deleteProjectCopy, listProjects } from '../../io/persistence';
import { editedAgo, listRecents, removeRecent, trashRecent, type RecentDoc } from '../../io/recents';
import { native } from '@forge/desktop';
import { Prefs, setPrefs } from '../../state/prefs';
import { confirmBox } from '../components/dialog';
import { toast } from '../components/toast';
import { contextMenu } from '../ctxmenu';
import { demoCards } from './demo-cards';
import { createComposition, newView } from './new-view';

const ago = (t: number) => editedAgo(t).replace(/^Edited /, '');
const sizeText = (r: RecentDoc) => `${r.w} × ${r.h}${r.fps ? ` · ${fmtNum(r.duration ?? 0, 2)} s` : ''}`;
let view: HTMLElement | null = null;

const start = { label: 'New composition', icon: 'plus', title: `Pick a size, or set your own (${MODK}+N)`, primary: true, run: () => screen.go('new') };
const open = { label: 'Open…', icon: 'folder', title: `Open a project, an SVG or a picture (${MODK}+O)`, run: () => void openFileDialog() };

const screen: StartScreen = new StartScreen({
  name: BRAND.name, logo: h('img', { src: './icons/favicon.svg', alt: '' }),
  memory: { get: () => Prefs.home, set: (home) => setPrefs({ home }) },
  first: () => (listRecents().length ? 'recent' : 'new'),
  pins: { get: () => Prefs.homePins, set: (homePins) => setPrefs({ homePins }) },
  atStart: { get: () => Prefs.startScreen, set: (startScreen) => setPrefs({ startScreen }), title: `Off: ${BRAND.name} starts with the compositions you had open` },
  keys: () => document.body.classList.contains('mf-home') && !document.querySelector('.modal, .db, .cm'),
  pages: [
    { id: 'recent', name: 'Recent', desc: 'Files you opened or made', icon: 'history', actions: () => [start, open], body: recent },
    { id: 'new', name: 'New composition', desc: 'Size, frame rate and length', icon: 'newDoc', full: () => true, actions: () => [open], body: () => [view ??= newView({ inPage: true, done: createComposition }).el] },
    { id: 'projects', name: 'Projects', desc: 'Compositions saved in the app', icon: 'docSetup', actions: () => [start, open], body: projects },
    { id: 'demos', name: 'Demos', desc: 'Finished examples to take apart', icon: 'mfFilm', actions: () => [start, open], body: () => screen.group('Demos', demoCards()) },
  ],
});

function recent() {
  const list = listRecents();
  if (!list.length) return [screen.empty({ icon: 'history', title: 'No recent files yet', text: 'Files you open or make show up here. To look around, open a demo.', action: { label: 'Show the demos', title: 'Finished examples to take apart', run: () => screen.go('demos') } })];
  const isOpen = (r: RecentDoc) => Docs.findOpen({ uid: r.id, path: r.path }) >= 0;
  const card = (r: RecentDoc): StartRecent => {
    const there = isOpen(r), go = () => void openRecent(r), forget = () => void removeRecent(r.id).then(() => screen.draw());
    return {
      key: r.id, time: r.edited, name: r.name, sub: `${ago(r.edited)} · ${sizeText(r)}`, path: r.path, img: r.thumb || null, whole: true, badge: there ? 'Open' : undefined,
      title: `${r.name}${r.path ? `\n${r.path}` : ''}${there ? '\nAlready open: click to go to its tab' : ''}\nRight-click for more · Delete takes it off the list`, open: go, forget,
      menu: (x, y) => contextMenu(x, y, [{ head: r.name }, { label: there ? 'Go to its tab' : 'Open', icon: 'folder', run: go }, { label: screen.pinned(r.id) ? 'Unpin' : 'Pin to the top', icon: 'pin', run: () => screen.togglePin(r.id) }, null, { label: 'Remove from this list', icon: 'close', run: forget }, ...(r.path && native() ? [{ label: 'Move the file to the Recycle Bin…', icon: 'trash', run: () => void confirmBox('Recycle Bin', `Move “${r.path}” to the Recycle Bin? It also leaves this list.`, 'Move to Recycle Bin').then(async (yes) => { if (yes) { if (!(await trashRecent(r))) toast('The file could not be moved to the Recycle Bin'); screen.draw(); } }) }] : [])]),
    };
  };
  const r = list[0];
  return [screen.banner({ img: r.thumb || null, kicker: isOpen(r) ? 'Open now' : 'Last composition', name: r.name, sub: `${editedAgo(r.edited)} · ${r.path ?? sizeText(r)}`, open: () => void openRecent(r) }), ...screen.recents(list.map(card))];
}

async function projects() {
  const list = await listProjects();
  if (!list.length) return [screen.empty({ icon: 'docSetup', title: 'No projects yet', text: 'Compositions you save (Ctrl+S) show up here.' })];
  return screen.group('Projects', list.map((p) => {
    const go = () => void openStoredProject(p.name);
    const gone = async () => { if (await confirmBox('Delete project', `Delete the app’s copy of “${p.name}”? Files you saved elsewhere stay.`, 'Delete')) { await deleteProjectCopy(p.name); screen.draw(); } };
    return { name: p.name, sub: `${ago(p.modified)} · ${Math.max(1, Math.round(p.size / 1024))} KB`, title: `${p.name}: saved in the app`, icon: 'docSetup', open: go, menu: (x: number, y: number) => contextMenu(x, y, [{ head: p.name }, { label: 'Open', icon: 'folder', run: go }, null, { label: 'Delete from the app…', icon: 'trash', run: () => void gone() }]) };
  }));
}

export const StartPage = {
  el: h('div', { class: 'home-page' }, screen.el) as HTMLElement,
  /** Called when Home shows: everything fresh (a new name, the files opened since). */
  show() { view = null; screen.open(); },
  hide() { /* nothing running */ },
};
