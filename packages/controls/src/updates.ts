// "A new version is out": each app reads the suite's list of versions (latest.json in the repository) a little after it
// starts and twice a day, and shows a button in its menu bar when there is a newer one of itself. Nothing is downloaded
// and nothing about the user is sent. Update hands over to the launcher (ForgeStudio.exe, through the forgestudio://
// link it registers), which closes the loop: it downloads, checks and replaces the program.
import { h } from './dom';

const FEED = 'https://raw.githubusercontent.com/LuaProgrammer/Forge-Studio/main/latest.json';
const PAGE = 'https://github.com/LuaProgrammer/Forge-Studio/releases/latest';

export interface UpdatePrefs { updateCheck?: boolean; updateSkip?: string }
export interface UpdateOptions {
  /** The app's id in the list ("VectorForge"). */
  app: string;
  version: string;
  get: () => UpdatePrefs;
  set: (p: UpdatePrefs) => void;
  /** Open a link outside the app; false (or a rejection) when nothing took it. */
  open: (url: string) => boolean | Promise<boolean>;
  toast: (text: string) => void;
}
interface Feed { tag: string; apps: Record<string, { version: string }>; news: { versions: Record<string, string>; notes: Record<string, string[]> }[] }

/** Is version `a` newer than `b`? */
export function newerVersion(a: string, b: string) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** The button for the menu bar (hidden until there is something) and `check`, for Help › Check for Updates. */
export function updateNotice(o: UpdateOptions): { el: HTMLElement; check: (asked?: boolean) => Promise<void> } {
  const btn = h('button', { class: 'upd-btn', type: 'button', hidden: true });
  let feed: Feed | null = null, pop: HTMLElement | null = null;
  const close = () => { pop?.remove(); pop = null; removeEventListener('pointerdown', away, true); removeEventListener('keydown', esc, true); };
  const away = (e: Event) => { if (!pop?.contains(e.target as Node) && e.target !== btn) close(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const link = async (url: string) => { try { return await o.open(url); } catch { return false; } };
  const show = () => {
    if (pop) { close(); return; }
    const v = feed!.apps[o.app].version;
    // Everything new since the version in use, not only the last step.
    const notes = feed!.news.filter((n) => n.versions?.[o.app] && newerVersion(n.versions[o.app], o.version)).flatMap((n) => n.notes[o.app] ?? []);
    const go = async () => {
      const ok = await link(`forgestudio://update/${o.app}.update`);
      if (ok) { close(); o.toast(`Forge Studio updates ${o.app}. Save your work and close ${o.app} first.`); } else { close(); await link(PAGE); o.toast('Opened the download page. With ForgeStudio.exe, updates are one click.'); }
    };
    pop = h('div', { class: 'upd-pop', role: 'dialog', 'aria-label': 'Update' },
      h('b', {}, `${o.app} ${v} is out`), h('span', { class: 'upd-now' }, `You have ${o.version}`),
      notes.length ? h('ul', {}, ...notes.slice(0, 8).map((t) => h('li', {}, t))) : null,
      h('div', { class: 'upd-row' }, h('button', { class: 'upd-go', type: 'button', onclick: () => void go() }, 'Update'),
        h('button', { type: 'button', onclick: () => { close(); void link(PAGE); } }, 'Download page'),
        h('button', { type: 'button', title: 'Say nothing until the next one', onclick: () => { o.set({ updateSkip: v }); btn.hidden = true; close(); } }, 'Skip this one')));
    document.body.append(pop);
    const r = btn.getBoundingClientRect();
    pop.style.top = `${r.bottom + 4}px`; pop.style.left = `${Math.max(6, Math.min(innerWidth - pop.offsetWidth - 6, r.right - pop.offsetWidth))}px`;
    addEventListener('pointerdown', away, true); addEventListener('keydown', esc, true);
  };
  btn.onclick = show;
  const check = async (asked = false) => {
    if (!asked && o.get().updateCheck === false) return;
    try {
      const r = await fetch(FEED, { cache: 'no-cache' });
      if (!r.ok) throw new Error(String(r.status));
      feed = await r.json() as Feed;
    } catch { if (asked) o.toast('The list of versions could not be reached. Is this computer online?'); return; }
    const v = feed.apps?.[o.app]?.version ?? '0', has = newerVersion(v, o.version);
    btn.hidden = !has || (!asked && o.get().updateSkip === v);
    btn.textContent = `Update ${v}`;
    btn.title = `${o.app} ${v} is out`;
    if (asked) { if (!has) o.toast(`${o.app} ${o.version} is the newest version`); else if (!pop) show(); }
  };
  setTimeout(() => void check(), 5000);
  setInterval(() => void check(), 12 * 3600_000);
  return { el: btn, check };
}
