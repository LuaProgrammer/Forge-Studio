// The launcher's page: the apps (open, install, update), the projects used lately in any of them, what's new; and a
// page per app with its change log, where any version still there to download can be installed or gone back to.
interface Boot { token: string; version: string; files: string[]; settings: Record<string, string> }
interface AppState { id: string; dir: string; installed: boolean; version: string; running: boolean; /** Installed by the hub (so it can remove it). */ ours: boolean; /** Not installed, but its user's things are still there. */ kept: boolean }
interface State { root: string; own: string; git: boolean; ownGit: boolean; apps: AppState[] }
interface Version { version: string; date: string; notes: string[]; file?: string; size?: number }
interface FeedApp { version: string; file: string; size: number; versions?: Version[] }
interface News { tag: string; date: string; versions: Record<string, string>; notes: Record<string, string[]> }
interface Feed { tag: string; date: string; apps: Record<string, FeedApp>; news: News[] }
interface Recent { app: string; name: string; path: string; time: number; thumb?: string }
interface Going { stage?: string; part?: number; bytes?: number; total?: number; done?: boolean; error?: string; version?: string }

const boot = (window as unknown as { __FORGE__: Boot }).__FORGE__;
const ABOUT: Record<string, string> = {
  VectorForge: 'Vector art: shapes, paths, text and interface pieces.',
  MotionForge: 'Keyframe animation, sprite sheets and video.',
  SurfacePaint: 'Paint your 3D models and build materials.',
  ClipForge: 'Edit videos: long ones for YouTube, short ones for TikTok.',
};
const REPO = 'https://github.com/LuaProgrammer/Forge-Studio';

// ───────────── talking to the program ─────────────
async function call(path: string, query: Record<string, string> = {}, body?: string): Promise<Response> {
  const r = await fetch(`/api/${path}?${new URLSearchParams(query)}`, { method: body === undefined ? 'GET' : 'POST', body, headers: { 'x-forge-token': boot.token }, cache: 'no-store' });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `${path}: ${r.status}`);
  return r;
}
let root = boot.settings['hub.root'] ?? '';
/** The folder used before this one: SurfacePaint's projects and settings are brought along from there. */
let from = boot.settings['hub.from'] ?? '';
const hub = async <T>(what: string, q: Record<string, string> = {}) => (await call('job/hub', { do: what, root, ...q }, '')).json() as Promise<T>;
const keep = (k: string, v: string) => call('store/settings', {}, JSON.stringify(v ? { set: { [k]: v } } : { del: [k] }));
const web = (url: string) => void call('open', { url }, '');

// ───────────── the page ─────────────
type Kid = Node | string | false | null | undefined;
function h(tag: string, o: Record<string, unknown> = {}, ...kids: Kid[]): HTMLElement {
  const [name, ...cls] = tag.split('.'), el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(o)) if (v === false || v === undefined) continue; else if (typeof v === 'function') el.addEventListener(k, v as EventListener); else if (k === 'style') el.style.cssText = String(v); else el.setAttribute(k, v === true ? '' : String(v));
  el.append(...kids.filter((x): x is Node | string => !!x));
  return el;
}
const logo = (id: string, cls = '') => h(`img${cls && '.' + cls}`, { src: `logos/${id}.svg`, alt: '' });
const mb = (n: number) => `${Math.max(1, Math.round(n / 1048576))} MB`;
const ago = (t: number) => { const m = (Date.now() - t) / 60000; return m < 60 ? 'just now' : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 43200 ? `${Math.round(m / 1440)} d ago` : new Date(t).toLocaleDateString(); };
/** Is version a newer than b? */
const newer = (a = '', b = '') => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

/** The app whose page is open, what it is asking, and whether the whole change log shows. */
let shown = '', asking: { kind: 'uninstall' } | { kind: 'back'; version: string } | null = null, whole = false;
let state: State | null = null, feed: Feed | null = null, recents: Recent[] = [], going: Record<string, Going> = {}, problem = '', offline = '', pulling = false;
const page = document.getElementById('app')!;

const hasUpdate = (a: AppState) => a.installed && !!feed && newer(feed.apps[a.id]?.version, a.version);
const bar = (a: AppState) => {
  const g = going[a.id];
  return g && !g.done ? h('div.prog', {}, h('span', {}, g.stage === 'Downloading' && g.total ? `Downloading ${mb(g.bytes ?? 0)} of ${mb(g.total)}` : `${g.stage}…`), h('i', { style: `--p: ${Math.round((g.part ?? 0) * 100)}%` })) : null;
};
/** Open, Install or Update: what fits the app now. */
function actions(a: AppState) {
  const f = feed?.apps[a.id], up = hasUpdate(a) && !state!.git;
  return [
    a.installed ? h(`button.btn${up ? '' : '.main'}`, { click: stay(() => void start(a.id)) }, 'Open') : h('button.btn.main', { disabled: !f || state!.git, click: stay(() => void install(a.id)) }, 'Install'),
    up && h('button.btn.main', { click: stay(() => void install(a.id)) }, `Update to ${f!.version}`)];
}
/** A click on a button inside a card isn't a click on the card. */
const stay = (f: () => void) => (e: Event) => { e.stopPropagation(); f(); };
function card(a: AppState) {
  const f = feed?.apps[a.id], up = hasUpdate(a);
  const status = !a.installed ? (f ? `Not installed · ${mb(f.size)}` : 'Not installed') : a.version + (a.running ? ' · open' : '');
  const el = h('div.app', { style: `--c: var(--${a.id}); --on: var(--on-${a.id}, #fff)`, tabindex: 0, role: 'link', title: `${a.id}: what's new, versions, uninstall`, click: () => go(a.id), keydown: (e: KeyboardEvent) => { if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(a.id); } } },
    h('div.app-h', {}, logo(a.id), h('div.grow', {}, h('h3', {}, a.id), h('div.ver', {}, status, up ? h('b', {}, `  →  ${f!.version}`) : '')), h('span.chev', { 'aria-hidden': 'true' }, '›')),
    h('p', {}, ABOUT[a.id]),
    h('div.app-b', {}, ...(bar(a) ? [bar(a)] : actions(a))));
  return el;
}

// ───────────── an app's page ─────────────
function go(id: string) { shown = id; asking = null; whole = false; draw(); page.querySelector('main')!.scrollTop = 0; }
const day = (d: string) => new Date(d + 'T12:00').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
function appPage(a: AppState) {
  const f = feed?.apps[a.id], up = hasUpdate(a), busy = !!bar(a), versions = f?.versions ?? [], mine = recents.filter((r) => r.app === a.id);
  const ask = (text: string, yes: string, run: () => void) => h('div.bar.ask', {}, h('span.grow', {}, text), h('button.btn.main', { click: () => { asking = null; run(); } }, yes), h('button.btn.quiet', { click: () => { asking = null; draw(); } }, 'Cancel'));
  const entry = (v: Version) => {
    const here = a.installed && v.version === a.version, can = !!v.file && !state!.git && !busy && !here;
    const label = !a.installed ? 'Install this one' : newer(v.version, a.version) ? 'Update to this' : 'Go back to this';
    return h(`div.log-e${here ? '.here' : ''}`, {},
      h('div.log-h', {}, h('b', {}, v.version), h('span.dim', {}, day(v.date)), here && h('span.tag', {}, 'Installed'), v.version === f!.version && h('span.tag.new', {}, 'Newest'), h('span.grow'),
        can && h('button.btn.slim', { click: () => { if (a.installed && !newer(v.version, a.version)) { asking = { kind: 'back', version: v.version }; draw(); } else void install(a.id, v.version); } }, label)),
      asking?.kind === 'back' && asking.version === v.version && ask(`Go back from ${a.version} to ${v.version}? Projects saved with a newer version may not open in it.`, 'Go back', () => void install(a.id, v.version)),
      v.notes.length ? h('ul', {}, ...v.notes.map((n) => h('li', {}, n))) : h('p.dim', {}, 'Small fixes.'));
  };
  // The versions that can be installed first; the older ones are only there to read.
  const last = versions.map((v) => !!v.file).lastIndexOf(true), near = versions.slice(0, Math.max(last + 1, 8)), rest = versions.slice(near.length);
  return h('main.page', { style: `--c: var(--${a.id}); --on: var(--on-${a.id}, #fff)` },
    h('div.page-h', {}, logo(a.id), h('div.grow', {}, h('h2.big', {}, a.id), h('p', {}, ABOUT[a.id]),
      h('div.ver', {}, a.installed ? `Version ${a.version}${a.running ? ' · open' : ''}` : a.kept ? 'Not installed. Your projects and settings are still here.' : 'Not installed', up ? h('b', {}, `  →  ${f!.version} is out`) : '')),
      h('div.page-b', {}, ...(busy ? [bar(a)] : [...actions(a), a.installed && !state!.git && h('button.btn', { disabled: !a.ours, title: a.ours ? '' : 'This copy wasn’t installed by Forge Studio', click: () => { asking = { kind: 'uninstall' }; draw(); } }, 'Uninstall')]))),
    asking?.kind === 'uninstall' && ask(a.id === 'SurfacePaint' ? 'Uninstall SurfacePaint? Your projects, imported assets and settings stay in its folder, and are found again when you install it.' : `Uninstall ${a.id}? Your files and settings stay, and are found again when you install it.`, 'Uninstall', () => void uninstall(a.id)),
    h('div.two', {},
      h('div.sec', {}, h('h2', {}, 'Versions'),
        state!.git && h('p.dim', {}, 'The chosen folder is a Git copy, so versions can’t be changed here. Pick another folder at the bottom of the window to install apps.'),
        f ? (versions.length ? h('div.log', {}, ...near.map(entry), !!rest.length && (whole ? h('h3.older', {}, 'Before the current desktop app (not available to install)') : h('button.btn.quiet', { click: () => { whole = true; draw(); } }, `Show ${rest.length} older entries`)), ...(whole ? rest.map(entry) : [])) : h('div.none', {}, 'No change log yet.')) : h('div.none', {}, offline || 'Looking…')),
      h('div.sec', {}, h('h2', {}, 'Recent projects'), mine.length ? h('div.recents', {}, ...mine.slice(0, 9).map(recent)) : h('div.none', {}, `Projects you save or open in ${a.id} show up here.`),
        h('h2', {}, 'Folder'), h('div.where', {}, h('span.path', { title: a.dir }, a.dir), h('button.btn.quiet', { disabled: !a.installed && !a.kept, click: () => void call('fs/reveal', { path: a.dir, folder: '1' }, '') }, 'Show')),
        h('button.btn.quiet.left', { click: () => web(`${REPO}/tree/main/apps/${a.id}`) }, 'Its page on GitHub'))));
}
function draw() {
  if (!state) return;
  const ups = state.apps.filter(hasUpdate), me = feed?.apps.ForgeStudio, mine = !!me && newer(me.version, boot.version), g = going.ForgeStudio;
  const scroll = page.querySelector('main')?.scrollTop ?? 0;
  const a = state.apps.find((x) => x.id === shown), none = !state.apps.some((x) => x.installed);
  const messages = [
    problem && h('div.bar.bad', {}, h('span.grow', {}, problem), h('button.btn.quiet', { click: () => { problem = ''; draw(); } }, 'Close')),
    mine && !state.ownGit && h('div.bar', {}, h('span.grow', {}, g?.done && !g.error ? `Forge Studio ${me!.version} is ready.` : `Forge Studio ${me!.version} is out (this is ${boot.version}).`),
      g?.done && !g.error ? h('button.btn.main', { click: () => void again() }, 'Restart') : h('button.btn.main', { disabled: !!g && !g.done, click: () => void install('ForgeStudio') }, g && !g.done ? `${g.stage}…` : 'Update')),
    ((state.git && ups.length > 0) || (mine && state.ownGit)) && h('div.bar', {}, h('span.grow', {}, state.git ? 'This folder is a copy of the Git repository, so updates come with a Git pull.' : `Forge Studio ${me!.version} is out. It runs from a Git copy, so it is updated with a Git pull.`),
      h('button.btn.main', { disabled: pulling, click: () => void pull() }, pulling ? 'Updating…' : 'Pull')),
  ];
  page.replaceChildren(
    h('div.top', {}, a ? h('button.btn.quiet.back', { click: () => { shown = ''; asking = null; draw(); } }, '‹ Back') : logo('ForgeStudio'), a ? null : h('h1', {}, 'Forge Studio'), h('div.grow'),
      offline ? h('span.dim', { title: offline }, offline === 'Nothing has been released yet' ? offline : 'Offline') : feed ? h('span.dim', {}, ups.length ? `${ups.length} update${ups.length > 1 ? 's' : ''}` : 'Everything is up to date') : h('span.dim', {}, 'Looking for updates…'),
      h('button.btn.quiet', { click: () => void look() }, 'Check again')),
    a ? appPage(a) : h('main', {},
      ...messages,
      none && !state.git && feed && h('div.bar', {}, h('span.grow', {}, state.ownGit ? `The apps are installed into ${state.root}, apart from the Git copy. SurfacePaint’s projects and settings come along from the copy.` : `The apps are installed into ${state.root}.`), h('button.btn.main', { disabled: Object.values(going).some((x) => !x.done), click: () => state!.apps.forEach((x) => void install(x.id)) }, `Install all ${['', 'one', 'two', 'three', 'four', 'five', 'six'][state.apps.length] ?? state.apps.length}`)),
      !state.git && ups.length > 1 && h('div.bar', {}, h('span.grow', {}, `${ups.map((x) => x.id).join(' and ')} have updates.`), h('button.btn.main', { click: () => ups.forEach((x) => void install(x.id)) }, 'Update all')),
      h('div.apps', {}, ...state.apps.map(card)),
      h('div.two', {},
        h('div.sec', {}, h('h2', {}, 'Recent projects'), recents.length ? h('div.recents', {}, ...recents.map(recent)) : h('div.none', {}, 'Projects you save or open in any of the apps show up here.')),
        h('div.sec', {}, h('h2', {}, 'What’s new'), feed ? news(feed.news.slice(0, 4)) : h('div.none', {}, offline || 'Looking…')))),
    h('div.foot', {}, h('span', {}, 'Apps in'), h('span.path', { title: state.root }, state.root), h('button.btn.quiet', { click: (e: MouseEvent) => folderMenu(e) }, 'Change…'), h('div.grow'),
      h('span', {}, `Forge Studio ${boot.version}`), h('button.btn.quiet', { click: () => web(REPO) }, 'GitHub')));
  if (a) page.querySelector('main')!.prepend(...messages.filter((m): m is HTMLElement => !!m));
  page.querySelector('main')!.scrollTop = scroll;
}
function recent(r: Recent) {
  const there = state!.apps.find((a) => a.id === r.app)?.installed;
  return h('button.rec', { style: `--c: var(--${r.app})`, title: `${r.path}\n${there ? `Open in ${r.app}` : `${r.app} isn't installed`}`, disabled: !there, click: () => void start(r.app, r.path) },
    h('div.rec-p', {}, r.thumb ? h('img', { src: r.thumb, alt: '' }) : logo(r.app, 'logo')),
    h('div.rec-t', {}, logo(r.app), h('span', {}, r.name, h('small', {}, ago(r.time)))));
}
const news = (list: News[]) => h('div.news', {}, ...list.map((n) => h('div.news-e', {}, h('div.news-d', {}, day(n.date)),
  ...Object.entries(n.notes).flatMap(([id, lines]) => [h('div.news-a', { style: `--c: var(--${id}, #888)` }, `${id === 'ForgeStudio' ? 'Forge Studio' : id} ${n.versions[id] ?? ''}`), h('ul', {}, ...lines.map((l) => h('li', {}, l)))]))));

function menu(e: MouseEvent, items: (null | string | { label: string; note?: string; run: () => void })[]) {
  document.querySelector('.menu')?.remove();
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const m = h('div.menu', {}, ...items.map((i) => (i === null ? h('hr') : typeof i === 'string' ? h('div', {}, i) : h('button', { click: () => { m.remove(); i.run(); } }, i.label, i.note ? h('span.dim', {}, i.note) : ''))));
  document.body.append(m);
  const b = m.getBoundingClientRect();
  m.style.left = `${Math.max(6, Math.min(innerWidth - b.width - 6, r.right - b.width))}px`;
  m.style.top = `${r.bottom + b.height + 6 > innerHeight ? r.top - b.height - 4 : r.bottom + 4}px`;
  const off = (ev: Event) => { if (ev instanceof KeyboardEvent ? ev.key === 'Escape' : !m.contains(ev.target as Node)) { m.remove(); removeEventListener('pointerdown', off, true); removeEventListener('keydown', off, true); } };
  addEventListener('pointerdown', off, true); addEventListener('keydown', off, true);
}
const folderMenu = (e: MouseEvent) => menu(e, [
  { label: 'Choose a folder…', run: async () => { const { paths } = await (await call('dialog', {}, JSON.stringify({ kind: 'folder', title: 'Where the apps are (or should go)', path: state!.root }))).json(); if (paths?.[0]) await move(paths[0]); } },
  ...(root ? [{ label: 'Back to the usual folder', run: () => void move('') }] : []),
  ...(state!.ownGit && !state!.git ? [{ label: 'Use the apps in the Git copy', run: () => void move(state!.own) }] : []),
  null, { label: 'Show the folder', run: () => void call('fs/reveal', { path: state!.root, folder: '1' }, '') },
]);

// ───────────── doing things ─────────────
const fail = (e: unknown) => { problem = e instanceof Error ? e.message : String(e); draw(); };
async function refresh() { try { [state, recents] = await Promise.all([hub<State>('state'), hub<Recent[]>('recents')]); draw(); } catch (e) { if (state) fail(e); else page.textContent = String(e); } }
let looked = 0;
/** Read the list of versions. `quiet`: by itself, so what is shown stays until there is an answer. */
async function look(quiet = false) {
  looked = Date.now();
  if (!quiet) { feed = null; offline = ''; draw(); }
  try { feed = await hub<Feed>('feed'); offline = ''; } catch (e) { if (!quiet) offline = (e as Error).message; }
  await refresh();
}
async function move(to: string) { if (state!.apps.some((a) => a.installed)) { from = state!.root; await keep('hub.from', from); } root = to; await keep('hub.root', to); await refresh(); }
async function start(id: string, file = '') { try { await hub('start', { id, file }); setTimeout(refresh, 2500); } catch (e) { fail(e); } }
async function uninstall(id: string) { problem = ''; try { await hub('uninstall', { id }); delete going[id]; } catch (e) { problem = (e as Error).message; } await refresh(); }
async function install(id: string, version = '') {
  problem = ''; going[id] = { stage: 'Starting' }; draw();
  try { await hub('install', { id, version, from }); void watch(); } catch (e) { delete going[id]; fail(e); }
}
let watching = false;
async function watch() {
  if (watching) return;
  watching = true;
  try {
    for (;;) {
      await new Promise((r) => setTimeout(r, 200));
      going = await hub<Record<string, Going>>('progress');
      for (const [id, g] of Object.entries(going)) if (g.done) { if (g.error) problem = `${id === 'ForgeStudio' ? 'Forge Studio' : id}: ${g.error}`; }
      const left = Object.values(going).some((g) => !g.done);
      if (left) draw(); else { await refresh(); break; }
    }
  } catch (e) { fail(e); } finally { watching = false; }
}
async function pull() {
  pulling = true; problem = ''; draw();
  try { await hub('pull'); } catch (e) { problem = (e as Error).message; }
  pulling = false; await look();
}
async function again() { try { await hub('restart'); await call('window/exit', {}, ''); } catch (e) { fail(e); } }

/** A file to open in another app (forgestudio://edit/MotionForge/<the path's UTF-8 bytes in hex>.edit, from ClipForge's
 *  Edit in MotionForge): the app is started with it, as the Open button does. The start job only opens files of the
 *  suite's own kinds that are there. */
function editLinks(files: string[]) {
  for (const f of files) {
    const m = /edit\/(\w+)\/([0-9a-f]+)\.edit\/?$/i.exec(f); if (!m || !(m[1] in ABOUT)) continue;
    const bytes = new Uint8Array((m[2].match(/../g) ?? []).map((x) => parseInt(x, 16)));
    void start(m[1], new TextDecoder().decode(bytes));
  }
}
/** An app asked for its update (forgestudio://update/VectorForge.update): do it, if there is one. */
function asked(files: string[]) {
  editLinks(files);
  const id = files.map((f) => /(\w+)\.update\/?$/.exec(f)?.[1]).find((x) => x && x in ABOUT), a = state?.apps.find((x) => x.id === id);
  if (!a) return;
  if (state!.git) { if (hasUpdate(a)) void pull(); } else if (hasUpdate(a)) void install(a.id);
}
async function listen() {
  for (;;) {
    try {
      for (const ev of await (await call('events')).json() as { open?: string[]; close?: boolean }[]) {
        if (ev.close) { await call('window/exit', {}, ''); return; }
        if (ev.open) { await look(); asked(ev.open); }
      }
    } catch { await new Promise((r) => setTimeout(r, 1500)); }
  }
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && shown && !document.querySelector('.menu')) { if (asking) asking = null; else shown = ''; draw(); } });
addEventListener('focus', () => { if (!watching) void (Date.now() - looked > 60_000 ? look(true) : refresh()); });
void (async () => { await refresh(); await look(); asked(boot.files ?? []); if (Object.values(going).length) void watch(); void listen(); })();
