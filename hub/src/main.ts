// The launcher's page: the three apps (open, install, update), the projects used lately in any of them, what's new.
interface Boot { token: string; version: string; files: string[]; settings: Record<string, string> }
interface AppState { id: string; dir: string; installed: boolean; version: string; running: boolean }
interface State { root: string; own: string; git: boolean; apps: AppState[] }
interface FeedApp { version: string; file: string; size: number }
interface News { tag: string; date: string; versions: Record<string, string>; notes: Record<string, string[]> }
interface Feed { tag: string; date: string; apps: Record<string, FeedApp>; news: News[] }
interface Recent { app: string; name: string; path: string; time: number; thumb?: string }
interface Going { stage?: string; part?: number; bytes?: number; total?: number; done?: boolean; error?: string; version?: string }

const boot = (window as unknown as { __FORGE__: Boot }).__FORGE__;
const ABOUT: Record<string, string> = {
  VectorForge: 'Vector art: shapes, paths, text and interface pieces.',
  MotionForge: 'Keyframe animation, sprite sheets and video.',
  SurfacePaint: 'Paint your 3D models and build materials.',
};
const REPO = 'https://github.com/LuaProgrammer/Forge-Studio';

// ───────────── talking to the program ─────────────
async function call(path: string, query: Record<string, string> = {}, body?: string): Promise<Response> {
  const r = await fetch(`/api/${path}?${new URLSearchParams(query)}`, { method: body === undefined ? 'GET' : 'POST', body, headers: { 'x-forge-token': boot.token }, cache: 'no-store' });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `${path}: ${r.status}`);
  return r;
}
let root = boot.settings['hub.root'] ?? '';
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

let state: State | null = null, feed: Feed | null = null, recents: Recent[] = [], going: Record<string, Going> = {}, problem = '', offline = '', pulling = false;
const page = document.getElementById('app')!;

const hasUpdate = (a: AppState) => a.installed && !!feed && newer(feed.apps[a.id]?.version, a.version);
function card(a: AppState) {
  const g = going[a.id], f = feed?.apps[a.id], up = hasUpdate(a), busy = g && !g.done;
  const status = !a.installed ? (f ? `${f.version} · ${mb(f.size)}` : '') : a.version + (a.running ? ' · open' : '');
  return h('div.app', { style: `--c: var(--${a.id})` },
    h('div.app-h', {}, logo(a.id), h('div.grow', {}, h('h3', {}, a.id), h('div.ver', {}, status, up ? h('b', {}, `  →  ${f!.version}`) : '')),
      a.installed && h('button.more', { title: 'More', 'aria-label': `More for ${a.id}`, click: (e: MouseEvent) => appMenu(e, a) }, '⋯')),
    h('p', {}, ABOUT[a.id]),
    busy
      ? h('div.app-b', {}, h('div.prog', {}, h('span', {}, g.stage === 'Downloading' && g.total ? `Downloading ${mb(g.bytes ?? 0)} of ${mb(g.total)}` : `${g.stage}…`), h('i', { style: `--p: ${Math.round((g.part ?? 0) * 100)}%` })))
      : h('div.app-b', {},
        a.installed ? h(`button.btn${up && !state!.git ? '' : '.main'}`, { click: () => void start(a.id) }, 'Open')
          : h('button.btn.main', { disabled: !f, click: () => void install(a.id) }, 'Install'),
        up && !state!.git && h('button.btn.main', { click: () => void install(a.id) }, `Update to ${f!.version}`)));
}
function draw() {
  if (!state) return;
  const ups = state.apps.filter(hasUpdate), me = feed?.apps.ForgeStudio, mine = !!me && newer(me.version, boot.version), g = going.ForgeStudio;
  const scroll = page.querySelector('main')?.scrollTop ?? 0;
  page.replaceChildren(
    h('div.top', {}, logo('ForgeStudio'), h('h1', {}, 'Forge Studio'), h('div.grow'),
      offline ? h('span.dim', { title: offline }, 'Offline') : feed ? h('span.dim', {}, ups.length ? `${ups.length} update${ups.length > 1 ? 's' : ''}` : 'Everything is up to date') : h('span.dim', {}, 'Looking for updates…'),
      h('button.btn.quiet', { click: () => void look() }, 'Check again')),
    h('main', {},
      problem && h('div.bar.bad', {}, h('span.grow', {}, problem), h('button.btn.quiet', { click: () => { problem = ''; draw(); } }, 'Close')),
      mine && !state.git && h('div.bar', {}, h('span.grow', {}, g?.done && !g.error ? `Forge Studio ${me!.version} is ready.` : `Forge Studio ${me!.version} is out (this is ${boot.version}).`),
        g?.done && !g.error ? h('button.btn.main', { click: () => void again() }, 'Restart') : h('button.btn.main', { disabled: !!g && !g.done, click: () => void install('ForgeStudio') }, g && !g.done ? `${g.stage}…` : 'Update')),
      state.git && (ups.length > 0 || mine) && h('div.bar', {}, h('span.grow', {}, 'This folder is a copy of the Git repository, so updates come with a Git pull.'),
        h('button.btn.main', { disabled: pulling, click: () => void pull() }, pulling ? 'Updating…' : 'Update all')),
      !state.git && ups.length > 1 && h('div.bar', {}, h('span.grow', {}, `${ups.map((a) => a.id).join(' and ')} have updates.`), h('button.btn.main', { click: () => ups.forEach((a) => void install(a.id)) }, 'Update all')),
      h('div.apps', {}, ...state.apps.map(card)),
      h('div.two', {},
        h('div.sec', {}, h('h2', {}, 'Recent projects'), recents.length ? h('div.recents', {}, ...recents.map(recent)) : h('div.none', {}, 'Projects you save or open in any of the apps show up here.')),
        h('div.sec', {}, h('h2', {}, 'What’s new'), feed ? news(feed.news.slice(0, 4)) : h('div.none', {}, offline || 'Looking…')))),
    h('div.foot', {}, h('span', {}, 'Apps in'), h('span.path', { title: state.root }, state.root), h('button.btn.quiet', { click: (e: MouseEvent) => folderMenu(e) }, 'Change…'), h('div.grow'),
      h('span', {}, `Forge Studio ${boot.version}`), h('button.btn.quiet', { click: () => web(REPO) }, 'GitHub')));
  page.querySelector('main')!.scrollTop = scroll;
}
function recent(r: Recent) {
  const there = state!.apps.find((a) => a.id === r.app)?.installed;
  return h('button.rec', { style: `--c: var(--${r.app})`, title: `${r.path}\n${there ? `Open in ${r.app}` : `${r.app} isn't installed`}`, disabled: !there, click: () => void start(r.app, r.path) },
    h('div.rec-p', {}, r.thumb ? h('img', { src: r.thumb, alt: '' }) : logo(r.app, 'logo')),
    h('div.rec-t', {}, logo(r.app), h('span', {}, r.name, h('small', {}, ago(r.time)))));
}
const news = (list: News[]) => h('div.news', {}, ...list.map((n) => h('div.news-e', {}, h('div.news-d', {}, new Date(n.date + 'T12:00').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })),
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
function appMenu(e: MouseEvent, a: AppState) {
  // Every version still there to download, newest first.
  const seen = new Set<string>(), old = (feed?.news ?? []).filter((n) => n.tag && n.versions[a.id] && n.versions[a.id] !== a.version && !seen.has(n.versions[a.id]) && seen.add(n.versions[a.id]));
  menu(e, [
    { label: 'Show its folder', run: () => void call('fs/reveal', { path: a.dir, folder: '1' }, '') },
    { label: 'Its page on GitHub', run: () => web(`${REPO}/tree/main/apps/${a.id}`) },
    ...(state!.git || !old.length ? [] : [null, 'Switch to another version', ...old.map((n) => ({ label: n.versions[a.id], note: n.date, run: () => void install(a.id, n.tag) }))]),
  ]);
}
const folderMenu = (e: MouseEvent) => menu(e, [
  { label: 'Choose a folder…', run: async () => { const { paths } = await (await call('dialog', {}, JSON.stringify({ kind: 'folder', title: 'Where the apps are (or should go)', path: state!.root }))).json(); if (paths?.[0]) await move(paths[0]); } },
  ...(state!.root !== state!.own ? [{ label: 'Back to this program’s folder', run: () => void move('') }] : []),
  null, { label: 'Show the folder', run: () => void call('fs/reveal', { path: state!.root, folder: '1' }, '') },
]);

// ───────────── doing things ─────────────
const fail = (e: unknown) => { problem = e instanceof Error ? e.message : String(e); draw(); };
async function refresh() { try { [state, recents] = await Promise.all([hub<State>('state'), hub<Recent[]>('recents')]); draw(); } catch (e) { if (state) fail(e); else page.textContent = String(e); } }
async function look() {
  feed = null; offline = ''; draw();
  try { feed = await hub<Feed>('feed'); } catch (e) { offline = (e as Error).message; }
  await refresh();
}
async function move(to: string) { root = to; await keep('hub.root', to); await refresh(); }
async function start(id: string, file = '') { try { await hub('start', { id, file }); setTimeout(refresh, 2500); } catch (e) { fail(e); } }
async function install(id: string, tag = '') {
  problem = ''; going[id] = { stage: 'Starting' }; draw();
  try { await hub('install', { id, tag }); void watch(); } catch (e) { delete going[id]; fail(e); }
}
let watching = false;
async function watch() {
  if (watching) return;
  watching = true;
  try {
    for (;;) {
      await new Promise((r) => setTimeout(r, 200));
      going = await hub<Record<string, Going>>('progress');
      for (const [id, g] of Object.entries(going)) if (g.done && (g.error || id !== 'ForgeStudio')) { if (g.error) problem = `${id === 'ForgeStudio' ? 'Forge Studio' : id}: ${g.error}`; }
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

/** An app asked for its update (forgestudio://update/VectorForge.update): do it, if there is one. */
function asked(files: string[]) {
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
addEventListener('focus', () => { if (!watching) void refresh(); });
void (async () => { await refresh(); await look(); asked(boot.files ?? []); if (Object.values(going).length) void watch(); void listen(); })();
