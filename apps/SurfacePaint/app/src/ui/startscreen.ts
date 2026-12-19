import { BRAND, logoImg } from '../brand';
// The start screen (the shared one, packages/controls/src/startscreen.ts, with SurfacePaint's pages): shown in the empty viewport when no project is open (and from File › Start screen). Like the
// home screens of Substance's apps: the workspaces down the left (Texture Painting, Material Lab, Material Graph),
// and what to start from on the right: recent projects or files, samples, templates and your own materials.
import { h, esc, fmtAgo, fmtBytes, bus } from '../util';
import { icon } from './icons';
import { StartScreen, type StartAction, type StartRecent } from '@forge/controls/startscreen';
import { toast } from './toast';
import { S } from '../core/state';
import { PREFS, setPrefs } from '../core/prefs';
import { api, isOnline } from '../io/api';
import { listRecents, forgetRecent, type RecentProject } from '../io/recents';
import { openProjectByName, openProjectPath, openProjectBlob } from '../io/project';
import { samples, refreshSamples, type SampleProject } from '../library/previewmodels';
import { showMenu, modal } from './widgets';
import { newProjectForm } from './dialogs';
import { openMatLab, openMaterialGraph, openBuiltinGraph, continueMaterialGraph, templateThumb, TEMPLATES, GRAPH_TEMPLATES, canContinue, isMaterialFile } from '../proc/matlab';
import { library, matThumb } from '../io/library';
import { ASIDE } from '../core/state';
import { switchTo } from './wstabs';
import { materialSession } from '../proc/matlab';

// pinned recents, and the recents seen last time (a file that has gone since shows as missing, to locate or remove)
const lsGet = <T>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const lsSet = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };
const PINS = 'sp.start.pins', SEEN = 'sp.start.seen';
const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();

/** What SurfacePaint can be used for, down the left of the start screen. Add one here to add a workspace. */
interface Workspace { id: string; name: string; desc: string; icon: string }
export const WORKSPACES: Workspace[] = [
  { id: 'paint', name: 'Texture Painting', desc: 'Paint and layer materials on your own 3D model, then export its textures', icon: 'brush' },
  { id: 'material', name: 'Material Lab', desc: 'Build tiling materials from layers: patterns, filters and wear, like Substance Sampler', icon: 'sphere' },
  { id: 'graph', name: 'Material Graph', desc: 'Build tiling materials from nodes joined by wires, like Substance Designer', icon: 'nodes' },
];

type Hooks = { newProject: () => void; openProject: () => void; confirmDiscard: () => Promise<boolean>; done?: () => void };

/** Open a sample project. It is a copy: saving it puts it in your Projects folder, the sample stays as it was. */
export async function openSample(x: SampleProject) {
  const r = await fetch(api.libUrl(x.rel)); if (!r.ok) throw new Error('The sample file is missing (' + x.rel + ').');
  await openProjectBlob(await r.blob(), null);
  S.name = x.name; S.projectName = null; S.projectPath = null; S.dirty = false; bus.emit('project');
  toast(`Opened the ${x.name} sample. Save keeps your copy in Projects; the sample stays as it was.`, 'ok', undefined, 6000);
}

/** The start screen's contents: the suite's shared one (packages/controls/src/startscreen.ts), with the workspaces as its
 *  pages. `hooks` are the New / Open dialogs (from dialogs.ts, which imports this file). */
export function startScreen(hooks: Hooks): HTMLElement {
  let form: Awaited<ReturnType<typeof newProjectForm>> | null = null; let formBusy = false; let formEl: HTMLElement | null = null;
  let recents: RecentProject[] | null = null; let missing: RecentProject[] = [];
  const run = async (f: () => Promise<void>) => { if (!(await hooks.confirmDiscard())) return; try { await f(); hooks.done?.(); } catch (e: any) { toast(e.message || String(e), 'bad', undefined, 8000); } };
  const openRecent = (p: RecentProject) => run(async () => { if (p.inProjects) await openProjectByName(p.name); else await openProjectPath(p.path); });
  const forget = async (p: RecentProject) => { await forgetRecent(p.path).catch(() => {}); recents = (recents || []).filter((x) => x.path !== p.path); missing = missing.filter((x) => x.path !== p.path); lsSet(SEEN, lsGet<RecentProject[]>(SEEN, []).filter((x) => norm(x.path) !== norm(p.path))); ss.draw(); };
  const gone = (p: RecentProject): StartRecent => ({ key: norm(p.path), time: 0, missing: true, name: p.name, sub: 'Missing: moved or deleted', icon: 'cube', title: p.path + '\nThe file is not there any more. Click to find it, or right-click to remove it from the list', path: p.path,
    open: () => hooks.openProject(), forget: () => void forget(p), menu: (x, y) => showMenu([{ label: 'Locate…', run: () => hooks.openProject() }, { label: 'Remove from this list', run: () => void forget(p) }], x, y) });
  const recent = (p: RecentProject): StartRecent => ({ key: norm(p.path), time: p.mtime * 1000, img: p.thumb, icon: 'cube', name: p.name, sub: `${fmtAgo(p.mtime * 1000)} · ${fmtBytes(p.size)}`, title: p.path + '\nRight-click for more · Delete removes it from the list', path: p.path,
    open: () => void openRecent(p), forget: () => void forget(p),
    menu: (x, y) => showMenu([
      { label: 'Open', run: () => void openRecent(p) },
      { label: ss.pinned(norm(p.path)) ? 'Unpin' : 'Pin to the top', icon: 'pin', run: () => ss.togglePin(norm(p.path)) },
      { label: 'Remove from this list', run: () => void forget(p) },
      { label: 'Move the file to the Recycle Bin…', run: () => void modal('Recycle Bin', '<p>Move <b>' + esc(p.name) + '</b> to the Recycle Bin? The project file goes there and it leaves this list.</p>', [{ label: 'Cancel', value: null }, { label: 'Move to Recycle Bin', value: 'go', primary: true }], { width: 420 }).then(async (v) => {
        if (v !== 'go') return;
        try { await api.trashProject(p.path); toast(p.name + ' moved to the Recycle Bin', 'ok'); } catch (e: any) { toast('Could not move it: ' + (e.message || e), 'bad'); return; }
        recents = (recents || []).filter((x) => x.path !== p.path); lsSet(SEEN, lsGet<RecentProject[]>(SEEN, []).filter((x) => norm(x.path) !== norm(p.path))); ss.draw();
      }) },
    ], x, y) });
  /** Until the server has answered. */
  const waiting = () => new Promise<Node[]>(() => {});

  /** Material Lab and Material Graph: start from a template, carry on with the draft, or open one you saved. */
  const material = (graph: boolean) => {
    const mine = (library.index?.materials || []).filter((m: any) => m.stack && !!m.stack.graph === graph);
    const open = (d: any, name?: string) => (graph ? openMaterialGraph(d) : openMatLab(d, name ?? null)); const copy = (d: any) => JSON.parse(JSON.stringify(d));
    const k = graph ? 'graph' : 'stack'; const ses = materialSession(k); const ic = graph ? 'nodes' : 'sphere';
    return [
      ses ? ss.banner({ icon: ic, kicker: ses.active ? 'Open now' : 'Set aside in its tab', name: ses.name, sub: ses.dirty ? 'Unsaved changes' : 'Pick up where you left off', open: () => void switchTo(k) })
        : canContinue(k) ? ss.banner({ icon: ic, kicker: 'Your last ' + (graph ? 'graph' : 'material'), name: 'Continue the draft', sub: 'Kept from your last session', open: () => void (graph ? continueMaterialGraph() : openMatLab()) }) : null,
      // material files saved or opened lately (.sfp files that hold a material)
      ...ss.group('Recent files', (recents || []).filter((p) => isMaterialFile(p.path)).map(recent)),
      ...ss.group('Start from', (graph ? GRAPH_TEMPLATES : TEMPLATES).map((t) => ({ name: t.name, sub: t.desc, title: t.desc, icon: ic, img: () => templateThumb(t.make()), open: () => void open(t.make()) })), false),
      ...ss.group('Your materials', mine.map((m: any) => ({ name: m.name, sub: 'In your Library', title: m.stackPath || m.name, icon: ic, img: () => matThumb(m), open: () => void open(copy(m.stack), m.name) }))),
      // the built-in procedural materials, opened as graphs to change and save as your own
      ...(graph ? ss.group('Built-in materials', (library.index?.materials || []).filter((m: any) => m.proc && !m.stack).map((m: any) => ({ name: m.name, sub: 'Built-in · ' + (m.source || '').replace(/^Procedural · /, ''), title: (m.desc || m.name) + ' (opens as a graph you can change and save)', icon: ic, img: () => matThumb(m), open: () => void openBuiltinGraph(m.proc) }))) : []),
    ];
  };
  const materialActions = (graph: boolean): StartAction[] => [
    { label: graph ? 'New graph' : 'New material', icon: 'plus', primary: true, title: graph ? 'A new graph: a tile pattern into the color and height, ready to change' : 'A blank material', run: () => void (graph ? openMaterialGraph() : openMatLab(TEMPLATES[0].make())) },
    { label: 'Open…', icon: 'folder', title: 'Open a material file (.sfp) you saved or were given', run: () => hooks.openProject() },
    ...(canContinue(graph ? 'graph' : 'stack') ? [{ label: 'Continue', icon: 'history', title: graph ? 'The graph you were last working on' : 'The material you were last working on', run: () => void (graph ? continueMaterialGraph() : openMatLab()) }] : []),
  ];

  /** The New project settings, right here (the same form as File › New). */
  const newProject = () => {
    if (formEl) { form?.refresh(); return [formEl]; }
    const body = formEl = h('div.ss-new', {}, h('span.dim', { text: 'Loading…' }));
    void newProjectForm().then((f) => {
      form = f;
      const create = h('button.btn.primary', { type: 'button', title: 'Make the project with these settings', text: 'Create project' }) as HTMLButtonElement;
      const go = async () => { if (formBusy) return; if (!(await hooks.confirmDiscard())) return; formBusy = true; create.disabled = true; try { if (await f.create()) { form = null; formEl = null; hooks.done?.(); } } finally { formBusy = false; create.disabled = false; } };
      create.addEventListener('click', go);
      f.onPick = go; f.onReady = (ok) => { create.disabled = !ok || formBusy; };
      body.replaceChildren(f.el, h('div.ss-new-acts', {}, h('button.btn', { type: 'button', text: 'Back', title: 'Back to your recent projects', onclick: () => ss.go('paint', 'recent') }), create));
      f.refresh();
    });
    return [body];
  };
  const painting = (tab: string) => {
    if (tab === 'new') return newProject();
    if (tab === 'samples') return samples.length ? [ss.cards(samples.map((x) => ({ name: x.name, sub: x.description, long: true, whole: true, cls: 'sample', icon: 'cube', img: x.preview ? api.libUrl(x.preview) : null, title: x.description + (x.cameras.length ? '\nCamera presets: ' + x.cameras.join(', ') : ''), open: () => void run(() => openSample(x)) })))]
      : [ss.empty({ icon: 'sphere', title: 'No sample projects found', text: 'They live in Library\\Presets\\Sample Projects.' })];
    if (!recents) return waiting();
    const list = recents.filter((p) => !isMaterialFile(p.path)); const lost = missing.filter((p) => !isMaterialFile(p.path)); const a = ASIDE.painting; const first = list[0];
    return [
      a ? ss.banner({ icon: 'cube', kicker: 'Set aside in the Texture Painting tab', name: a.label, sub: a.dirty ? 'Unsaved changes' : 'Pick up where you left off', open: () => void switchTo('paint') })
        : first ? ss.banner({ img: first.thumb, icon: 'cube', kicker: 'Last project', name: first.name, sub: fmtAgo(first.mtime * 1000) + ' · ' + first.path, open: () => void openRecent(first) }) : null,
      ...(list.length || lost.length ? ss.recents([...list.map(recent), ...lost.map(gone)])
        : [ss.empty({ icon: 'history', title: 'No recent projects yet', text: 'Projects you save or open show up here. To try things out right away, open a sample project.', action: { label: 'Show sample projects', title: 'Finished projects to look around in', run: () => ss.go('paint', 'samples') } })]),
    ];
  };

  const ss = new StartScreen({
    name: BRAND.name, logo: h('span', { html: logoImg(28) }),
    memory: { get: () => lsGet('sp.start', null), set: (v) => lsSet('sp.start', v) },
    pins: { get: () => lsGet<string[]>(PINS, []), set: (v) => lsSet(PINS, v) },
    atStart: { get: () => PREFS.startScreen !== false, set: (on) => setPrefs({ startScreen: on }), title: `Off: ${BRAND.name} opens the New project window at start instead` },
    keys: () => !!root.closest('.ss-modal') || (document.body.classList.contains('home') && !document.querySelector('.modal-back:not(.ss-back), .qs')),
    // drop a project, a material file or a model: inside the viewport its own drop handling opens it; in the window, the
    // window closes and the drop goes on to the viewport
    drop: (files) => {
      const vp = document.querySelector('.viewport'); if (root.closest('.viewport') || !vp) return false;
      hooks.done?.();
      const dt = new DataTransfer(); files.forEach((f) => dt.items.add(f)); const r = vp.getBoundingClientRect();
      vp.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      return true;
    },
    pages: WORKSPACES.map((w) => (w.id === 'paint' ? {
      ...w, tabs: [{ id: 'recent', name: 'Recent', icon: 'history' }, { id: 'samples', name: 'Sample projects', icon: 'sphere' }, { id: 'new', name: 'New project', icon: 'plus' }], full: (tab) => tab === 'new', body: painting,
      actions: () => [{ label: 'New project', icon: 'plus', primary: true, title: 'Start from a mesh: the settings open here', run: () => ss.go('paint', 'new') }, { label: 'Open…', icon: 'folder', title: 'Open a project file (Ctrl+O)', run: () => hooks.openProject() }],
    } : { ...w, body: () => material(w.id === 'graph'), actions: () => materialActions(w.id === 'graph') })),
  });
  const root = ss.el;
  const load = async () => {
    if (!isOnline()) { recents = []; ss.draw(); return; }
    const [r] = await Promise.all([listRecents(), samples.length ? Promise.resolve() : refreshSamples()]);
    recents = r;
    // files listed last time but not now: moved or deleted
    const now = new Set(r.map((p) => norm(p.path))); const seen = lsGet<RecentProject[]>(SEEN, []);
    missing = seen.filter((p) => !now.has(norm(p.path)) && !p.inProjects);
    lsSet(SEEN, [...r.filter((p) => !p.inProjects).map(({ thumb: _t, ...p }) => p), ...missing.map(({ thumb: _t, ...p }) => p)].slice(0, 40));
    ss.draw();
  };
  ss.draw(); void load();
  (root as any).reload = load;
  return root;
}

/** The start screen as a window over the app (File › Start screen, or with a project open). */
export function startScreenWindow(hooks: Hooks) {
  document.querySelector('.ss-back')?.remove();
  const back = h('div.modal-back.ss-back');
  const close = () => { back.remove(); document.removeEventListener('keydown', key, true); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const el = startScreen({ ...hooks, newProject: () => { close(); hooks.newProject(); }, openProject: () => { close(); hooks.openProject(); }, done: close });
  const dlg = h('div.modal.ss-modal', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Start screen' },
    h('button.ib.ss-close', { type: 'button', title: 'Close (Esc)', html: icon('close', 14), onclick: close }), el);
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  back.append(dlg); document.body.append(back); document.addEventListener('keydown', key, true);
}
