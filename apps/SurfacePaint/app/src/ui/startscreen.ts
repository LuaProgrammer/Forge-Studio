// The start screen: shown in the empty viewport when no project is open (and from File › Start screen). Like the
// home screens of Substance's apps: the workspaces down the left (Texture Painting, Material Lab, Material Graph),
// and what to start from on the right: recent projects or files, samples, templates and your own materials.
import { h, fmtAgo, fmtBytes, bus } from '../util';
import { icon } from './icons';
import { toast } from './toast';
import { S } from '../core/state';
import { PREFS, setPrefs } from '../core/prefs';
import { api, isOnline } from '../io/api';
import { listRecents, forgetRecent, type RecentProject } from '../io/recents';
import { openProjectByName, openProjectPath, openProjectBlob } from '../io/project';
import { samples, refreshSamples, type SampleProject } from '../library/previewmodels';
import { showMenu } from './widgets';
import { newProjectForm } from './dialogs';
import { openMatLab, openMaterialGraph, openBuiltinGraph, continueMaterialGraph, materialPicture, TEMPLATES, GRAPH_TEMPLATES, canContinue, isMaterialFile } from '../proc/matlab';
import { library, matThumb } from '../io/library';

/** What SurfacePaint can be used for, as tiles at the top of the start screen. Add one here to add a workspace. */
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

/** The start screen's contents. `hooks` are the New / Open dialogs (from dialogs.ts, which imports this file). */
export function startScreen(hooks: Hooks): HTMLElement {
  const root = h('div.ss', { role: 'region', 'aria-label': 'Start' });
  let tab: 'recent' | 'samples' | 'new' = 'recent';
  let form: Awaited<ReturnType<typeof newProjectForm>> | null = null; let formBusy = false;
  let recents: RecentProject[] | null = null;
  // card size and grid / list, remembered
  const vs = { size: 130, view: 'grid' as 'grid' | 'list', ws: 'paint' };
  try { Object.assign(vs, JSON.parse(localStorage.getItem('sp.start') || '{}')); } catch { /* */ }
  const keep = () => { try { localStorage.setItem('sp.start', JSON.stringify(vs)); } catch { /* */ } };
  const MIN = 100, MAX = 260;
  vs.size = Math.min(MAX, Math.max(MIN, +vs.size || 130));
  const tabBtn = (k: typeof tab, label: string, ic: string) => h('button.ss-tab', { type: 'button', 'aria-pressed': String(tab === k), html: icon(ic, 14) + `<span>${label}</span>`, onclick: () => { tab = k; draw(); } });
  const run = async (f: () => Promise<void>) => { if (!(await hooks.confirmDiscard())) return; try { await f(); hooks.done?.(); } catch (e: any) { toast(e.message || String(e), 'bad', undefined, 8000); } };

  const card = (o: { img: string | null; name: string; sub: string; title: string; open: () => void; menu?: (e: MouseEvent) => void; cls?: string; path?: string }) => {
    const pic = h('span.ss-pic');
    if (o.img) {
      const im = h('img', { src: o.img, alt: '', loading: 'lazy', draggable: 'false' }) as HTMLImageElement;
      im.addEventListener('error', () => { im.remove(); pic.classList.add('none'); pic.innerHTML = icon('cube', 26); });
      pic.append(im);
    } else { pic.classList.add('none'); pic.innerHTML = icon('cube', 26); }
    const b = h('button.ss-card' + (o.cls || ''), { type: 'button', title: o.title, onclick: o.open }, pic, h('span.ss-n', { text: o.name }), h('span.ss-s', { text: o.sub }), h('span.ss-p', { text: o.path ? '\u200e' + o.path + '\u200e' : '' }));
    if (o.menu) b.addEventListener('contextmenu', (e) => { e.preventDefault(); o.menu!(e); });
    return b;
  };
  const recentCard = (p: RecentProject) => card({
    img: p.thumb, name: p.name, sub: `${fmtAgo(p.mtime * 1000)} · ${fmtBytes(p.size)}`, title: p.path + '\nRight-click for more', path: p.path,
    open: () => run(async () => { if (p.inProjects) await openProjectByName(p.name); else await openProjectPath(p.path); }),
    menu: (e) => showMenu([
      { label: 'Open', run: () => run(async () => { if (p.inProjects) await openProjectByName(p.name); else await openProjectPath(p.path); }) },
      { label: 'Remove from this list', run: async () => { await forgetRecent(p.path); recents = recents!.filter((x) => x.path !== p.path); draw(); } },
    ], e.clientX, e.clientY),
  });
  const sampleCard = (x: SampleProject) => card({
    img: x.preview ? api.libUrl(x.preview) : null, name: x.name, sub: x.description, title: x.description + (x.cameras.length ? '\nCamera presets: ' + x.cameras.join(', ') : ''),
    open: () => run(() => openSample(x)), cls: '.sample',
  });

  /** A picture card made on demand (a template's or a material's picture is built when the card shows). */
  const picCard = (o: { name: string; sub: string; title: string; pic: () => string | null; open: () => void; ic?: string }) => {
    const pic = h('span.ss-pic'); const b = h('button.ss-card', { type: 'button', title: o.title, onclick: o.open }, pic, h('span.ss-n', { text: o.name }), h('span.ss-s', { text: o.sub }), h('span.ss-p'));
    requestAnimationFrame(() => { try { const u = o.pic(); if (u) pic.append(h('img', { src: u, alt: '', draggable: 'false' })); else { pic.classList.add('none'); pic.innerHTML = icon(o.ic || 'sphere', 26); } } catch { pic.classList.add('none'); pic.innerHTML = icon(o.ic || 'sphere', 26); } });
    return b;
  };
  const grid = (cards: HTMLElement[]) => { const g = h('div.ss-grid', {}, ...cards); g.classList.toggle('list', vs.view === 'list'); g.style.setProperty('--ss', vs.size + 'px'); return g; };
  const sec = (t: string, n?: number) => h('div.ss-sec', {}, h('span', { text: t }), n != null ? h('span.ss-count', { text: String(n) }) : '');
  /** Material Lab and Material Graph: start from a template, carry on with the draft, or open one you saved. */
  const materialBody = (graph: boolean) => {
    const mine = (library.index?.materials || []).filter((m: any) => m.stack && !!m.stack.graph === graph);
    const open = (d: any, name?: string) => (graph ? openMaterialGraph(d) : openMatLab(d, name ?? null));
    const tpl = (graph ? GRAPH_TEMPLATES : TEMPLATES).map((t) => picCard({ name: t.name, sub: t.desc, title: t.desc, ic: graph ? 'nodes' : 'sphere', pic: () => materialPicture(t.make()), open: () => open(t.make()) }));
    const yours = mine.map((m: any) => picCard({ name: m.name, sub: 'In your Library', title: m.stackPath || m.name, pic: () => matThumb(m), open: () => (graph ? openMaterialGraph(JSON.parse(JSON.stringify(m.stack))) : openMatLab(JSON.parse(JSON.stringify(m.stack)), m.name)) }));
    // the built-in procedural materials, opened as graphs to change and save as your own
    const builtins = graph ? (library.index?.materials || []).filter((m: any) => m.proc && !m.stack).map((m: any) => picCard({ name: m.name, sub: 'Built-in · ' + (m.source || '').replace(/^Procedural · /, ''), title: (m.desc || m.name) + ' (opens as a graph you can change and save)', pic: () => matThumb(m), open: () => void openBuiltinGraph(m.proc) })) : [];
    // material files saved or opened lately (.sfp files that hold a material)
    const files = (recents || []).filter((p) => isMaterialFile(p.path)).map(recentCard);
    return h('div.ss-body', {},
      files.length ? sec('Recent files', files.length) : '', files.length ? grid(files) : '',
      sec('Start from'), grid(tpl),
      yours.length ? sec('Your materials', yours.length) : '', yours.length ? grid(yours) : '',
      builtins.length ? sec('Built-in materials', builtins.length) : '', builtins.length ? grid(builtins) : '');
  };
  const draw = () => {
    const W = WORKSPACES.find((w) => w.id === vs.ws) || WORKSPACES[0];
    // the workspaces, down the left
    const nav = h('nav.ss-nav', { 'aria-label': 'Workspaces' }, ...WORKSPACES.map((w) => h('button.ss-navb' + (vs.ws === w.id ? '.on' : ''), { type: 'button', 'aria-pressed': String(vs.ws === w.id), title: w.desc, onclick: () => { vs.ws = w.id; tab = 'recent'; keep(); draw(); } },
      h('span.ss-navi', { html: icon(w.icon, 18) }), h('span.ss-navt', {}, h('b', { text: w.name }), h('span', { text: w.desc })))));
    const show = h('label.tg.ss-show', { title: 'Off: SurfacePaint opens the New project window at start instead' },
      h('input', { type: 'checkbox', checked: PREFS.startScreen !== false ? '' : undefined, onchange: (e: Event) => setPrefs({ startScreen: (e.target as HTMLInputElement).checked }) }), h('span.tg-box'), h('span.tg-lab', { text: 'Show at start' }));
    const side = h('aside.ss-side', {}, h('div.ss-brand', {}, h('span.ss-logo', { html: icon('brush', 16) }), h('span', { text: 'SurfacePaint' })), nav, h('div.grow'), show);
    // grid / list and the card size, like the Assets panel
    const views = h('div.shelf-views', {}, ...(['grid', 'list'] as const).map((v) => h('button.ib' + (vs.view === v ? '.on' : ''), { type: 'button', title: v === 'grid' ? 'Show as pictures' : 'Show as a list', 'aria-pressed': String(vs.view === v), html: icon(v === 'grid' ? 'texset' : 'log', 14), onclick: () => { vs.view = v; keep(); draw(); } })));
    const sizeIn = h('input.tsize', { type: 'range', min: MIN, max: MAX, value: vs.size, 'aria-label': 'Picture size', title: 'Picture size' }) as HTMLInputElement;
    const fillSize = () => sizeIn.style.setProperty('--p', ((vs.size - MIN) / (MAX - MIN)) * 100 + '%'); fillSize();
    sizeIn.addEventListener('input', () => { vs.size = +sizeIn.value; fillSize(); root.querySelectorAll<HTMLElement>('.ss-grid').forEach((g) => g.style.setProperty('--ss', vs.size + 'px')); keep(); });
    sizeIn.addEventListener('keydown', (e) => e.stopPropagation());
    const viewCtl = h('div.ss-view', {}, views, h('div.tsize-box', { title: 'Picture size' }, h('span.tsize-ic', { html: icon('tilesS', 12) }), sizeIn, h('span.tsize-ic', { html: icon('tilesL', 14) })));
    const top = (acts: HTMLElement) => h('header.ss-top', {}, h('div.ss-title', {}, h('span.ss-ti', { html: icon(W.icon, 20) }), h('div', {}, h('h2', { text: W.name }), h('p', { text: W.desc }))), acts);
    let main: HTMLElement;
    if (W.id === 'material' || W.id === 'graph') {
      const graph = W.id === 'graph';
      const acts = h('div.ss-acts', {},
        h('button.btn.primary', { type: 'button', html: icon('plus', 13) + `<span>${graph ? 'New graph' : 'New material'}</span>`, title: graph ? 'A new graph: a tile pattern into the color and height, ready to change' : 'A blank material', onclick: () => (graph ? openMaterialGraph() : openMatLab(TEMPLATES[0].make())) }),
        h('button.btn', { type: 'button', html: icon('folder', 13) + '<span>Open…</span>', title: 'Open a material file (.sfp) you saved or were given', onclick: () => hooks.openProject() }),
        canContinue(graph ? 'graph' : 'stack') ? h('button.btn', { type: 'button', html: icon('history', 13) + '<span>Continue</span>', title: graph ? 'The graph you were last working on' : 'The material you were last working on', onclick: () => (graph ? continueMaterialGraph() : openMatLab()) }) : '');
      root.classList.remove('wide');
      main = h('main.ss-main', {}, top(acts), materialBody(graph), h('div.ss-foot', {}, viewCtl, h('span')));
    } else {
      const acts = h('div.ss-acts', {},
        h('button.btn.primary', { type: 'button', html: icon('plus', 13) + '<span>New project</span>', title: 'Start from a mesh: the settings open here', onclick: () => { tab = 'new'; draw(); } }),
        h('button.btn', { type: 'button', html: icon('folder', 13) + '<span>Open…</span>', title: 'Open a project file (Ctrl+O)', onclick: () => hooks.openProject() }));
      const tabs = h('div.ss-tabs', { role: 'group' }, tabBtn('recent', 'Recent', 'history'), tabBtn('samples', 'Sample projects', 'sphere'), tabBtn('new', 'New project', 'plus'));
      let body: HTMLElement;
      if (tab === 'new') {
        // the New project settings, right here (the same form as File › New)
        body = h('div.ss-new', {}, h('span.dim', { text: 'Loading…' }));
        const fill = (f: NonNullable<typeof form>) => {
          const createBtn = h('button.btn.primary', { type: 'button', text: 'Create project' }) as HTMLButtonElement;
          const go = async () => { if (formBusy) return; if (!(await hooks.confirmDiscard())) return; formBusy = true; createBtn.disabled = true; try { if (await f.create()) { form = null; hooks.done?.(); } } finally { formBusy = false; createBtn.disabled = false; } };
          createBtn.addEventListener('click', go);
          f.onPick = go; f.onReady = (ok) => { createBtn.disabled = !ok || formBusy; };
          body.replaceChildren(f.el, h('div.ss-new-acts', {}, h('button.btn', { type: 'button', text: 'Back', onclick: () => { tab = 'recent'; draw(); } }), createBtn));
          f.refresh();
        };
        if (form) fill(form); else void newProjectForm().then((f) => { form = f; if (tab === 'new') fill(f); });
      } else if (tab === 'recent') {
        if (!recents) body = h('div.ss-grid.loading', {}, h('span.dim', { text: 'Loading…' }));
        else if (!recents.some((p) => !isMaterialFile(p.path))) body = h('div.ss-empty', {}, h('span.ss-emi', { html: icon('history', 28) }), h('b', { text: 'No recent projects yet' }), h('span', { text: 'Projects you save or open show up here. To try things out right away, open a sample project.' }),
          h('button.btn.small', { type: 'button', text: 'Show sample projects', onclick: () => { tab = 'samples'; draw(); } }));
        else body = grid(recents.filter((p) => !isMaterialFile(p.path)).map(recentCard));
      } else {
        body = samples.length ? grid(samples.map(sampleCard))
          : h('div.ss-empty', {}, h('span.ss-emi', { html: icon('sphere', 28) }), h('b', { text: 'No sample projects found' }), h('span', { text: 'They live in Library\\Presets\\Sample Projects.' }));
      }
      root.classList.toggle('wide', tab === 'new');
      main = h('main.ss-main', {}, top(acts), tabs, h('div.ss-body', {}, body), h('div.ss-foot', {}, tab === 'new' ? h('span') : viewCtl, h('span')));
    }
    root.replaceChildren(side, main);
  };
  const load = async () => {
    if (!isOnline()) { recents = []; draw(); return; }
    const [r] = await Promise.all([listRecents(), samples.length ? Promise.resolve() : refreshSamples()]);
    recents = r; draw();
  };
  draw(); void load();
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
