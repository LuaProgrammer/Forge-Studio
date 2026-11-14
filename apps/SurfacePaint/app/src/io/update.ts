// Updates: a release build (installed from SurfacePaint.zip) carries app/dist/version.json (build number and the
// release repository, written by tools/release.py). At start, and from Help › Check for updates, the latest release on
// GitHub is compared with it; a newer one is announced with its list of changes. Installing is Update.bat's job (the
// app cannot replace its own program while it runs).
import { api } from './api';
import { PREFS } from '../core/prefs';
import { h, esc } from '../util';
import { modal, tips, btn } from '../ui/widgets';
import { toast } from '../ui/toast';

export interface Version { build: number; sha?: string; date?: string; repo: string }
export interface Release { build: number; url: string; notes: string[]; date: string }
const DEFAULT_REPO = 'LuaProgrammer/SurfacePaint';
const LAST = 'sp.update.last', SKIP = 'sp.update.skip';
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* */ } } };

let mine: Version | null | undefined;
/** This copy's version, or null when it did not come from a release (a Git checkout: no update checks). */
export async function localVersion(): Promise<Version | null> {
  if (mine !== undefined) return mine;
  try { const r = await fetch('/app/version.json', { cache: 'no-store' }); mine = r.ok ? await r.json() : null; } catch { mine = null; }
  if (mine && !mine.repo) mine.repo = DEFAULT_REPO;
  return mine;
}
export async function latestRelease(repo: string): Promise<Release> {
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
  if (!r.ok) throw new Error(r.status === 404 ? 'no releases found (is the repository public?)' : 'GitHub answered ' + r.status);
  const j = await r.json();
  const build = parseInt(String(j.tag_name).replace(/\D/g, ''), 10) || 0;
  // the notes' first list is the changes
  const notes = String(j.body || '').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
  return { build, url: j.html_url, notes, date: j.published_at || '' };
}

/** Check for a newer release. Quiet (at start): at most every 6 hours, says nothing unless there is one (and not a
 *  skipped build). Manual: always answers. */
export async function checkForUpdates(manual = false) {
  const v = await localVersion();
  if (!v) { if (manual) noReleaseCopy(); return; }
  if (!manual) {
    if (PREFS.updateCheck === false) return;
    const last = +(ls.get(LAST) || 0); if (Date.now() - last < 6 * 3600e3) return;
  }
  let rel: Release;
  try { rel = await latestRelease(v.repo); } catch (e) { if (manual) toast('Could not check for updates: ' + (e as Error).message, 'bad'); return; }
  ls.set(LAST, String(Date.now()));
  if (rel.build <= v.build) { if (manual) toast(`SurfacePaint is up to date (build ${v.build})`, 'ok'); return; }
  if (!manual && ls.get(SKIP) === String(rel.build)) return;
  if (manual) { void updateDialog(v, rel); return; }
  toast(`SurfacePaint build ${rel.build} is out (you have ${v.build})`, '', { label: 'What’s new', run: () => void updateDialog(v, rel) }, 20000);
}

async function updateDialog(v: Version, rel: Release) {
  let root = ''; try { root = (await api.info()).root; } catch { /* */ }
  const body = h('div.form.upd', {},
    h('p', { html: `<b>Build ${rel.build}</b> is out. You have build ${v.build}.` }),
    rel.notes.length ? h('div.upd-notes', {}, h('div.dim', { text: 'What’s new' }), h('ul', {}, ...rel.notes.slice(0, 30).map((n) => h('li', { text: n })))) : null,
    h('div.dim', { text: 'To install it' }),
    tips(['Save your work and <b>close SurfacePaint</b>.', `Double-click <b>Update.bat</b> in the SurfacePaint folder${root ? ` (<span class="mono">${esc(root)}</span>)` : ''}. It downloads the update, keeps your projects, exports, settings and Custom Imports, and starts SurfacePaint again.`]),
    h('div.row', {}, root ? copyBtn('Copy the folder path', root) : null, copyBtn('Copy the release link', rel.url)));
  const r = await modal('Update available', body, [{ label: 'Skip this build', value: 'skip' }, { label: 'Later', value: null, primary: true }], { width: 520 });
  if (r === 'skip') ls.set(SKIP, String(rel.build));
}
function copyBtn(label: string, text: string) {
  return btn(label, () => { void navigator.clipboard?.writeText(text).then(() => toast('Copied', 'ok'), () => toast(text)); }, 'small');
}
function noReleaseCopy() {
  void modal('Check for updates', h('div.form', {}, h('p', { text: 'This copy of SurfacePaint was not installed from a release (it has no version file), so it cannot check for updates.' }),
    h('p', { html: `Get the latest from <span class="mono">https://github.com/${DEFAULT_REPO}/releases/latest</span> (SurfacePaint.zip), or keep pulling the Git repository.` })),
    [{ label: 'Close', value: 1, primary: true }], { width: 480 });
}
