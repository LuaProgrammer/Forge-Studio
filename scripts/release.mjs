// Puts what is committed on GitHub as downloads: one zip per app and one for the launcher, plus latest.json, which the
// launcher and the apps read to know what is new.
//   node scripts/release.mjs pack [folder]     only make the files (default: release/)
//   node scripts/release.mjs publish           pack, create the release, then commit and push latest.json
// Write what is new in releases/news.json first (newest on top, "tag" left empty: it is filled in here). The exes must be
// built and committed (npm run exe). `gh` must be signed in.
//
// releases/history.json: every version before the releases, from the commits; those with a `commit` run on their own and
// are packed from there, once, into the release "earlier-versions". releases/versions.json: every version there is to download.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), [what = 'pack', to = 'release'] = process.argv.slice(2), out = resolve(root, to), REPO = 'LuaProgrammer/Forge-Studio', EARLIER = 'earlier-versions';
const json = (f, none) => (none !== undefined && !existsSync(join(root, f)) ? none : JSON.parse(readFileSync(join(root, f), 'utf8')));
const put = (f, v) => writeFileSync(join(root, f), JSON.stringify(v, null, 1) + '\n');
const git = (...a) => execFileSync('git', a, { cwd: root, maxBuffer: 1 << 26 }).toString();
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

/** What goes into each download: files Git knows, from the app's folder. Never anyone's projects, imports or settings. */
const APPS = {
  VectorForge: { dir: 'apps/VectorForge', version: 'package.json', take: ['VectorForge.exe', 'WebView2Loader.dll', 'README.md'] },
  MotionForge: { dir: 'apps/MotionForge', version: 'package.json', take: ['MotionForge.exe', 'WebView2Loader.dll', 'README.md'] },
  ClipForge: { dir: 'apps/ClipForge', version: 'package.json', take: ['ClipForge.exe', 'WebView2Loader.dll', 'README.md'] },
  SurfacePaint: { dir: 'apps/SurfacePaint', version: 'app/package.json', take: ['SurfacePaint.exe', 'WebView2Loader.dll', 'README.md', 'app/dist', 'Library/Presets', 'Library/README.txt', 'Model Presets For texture tests', 'Models/README.txt'] },
  ForgeStudio: { dir: '', version: 'hub/package.json', take: ['ForgeStudio.exe', 'WebView2Loader.dll'] },
};

/** One app as it was in a commit, as a zip (`<app>/…` with a forge.json that lists its files). */
function zip(id, version, ref, name) {
  const a = APPS[id], strict = ref === 'HEAD';
  if (!strict) try { execFileSync('git', ['cat-file', '-e', `${ref}^{commit}`], { cwd: root, stdio: 'ignore' }); } catch { git('fetch', '-q', '--depth=1', 'origin', ref); }
  const all = git('ls-tree', '-r', '-z', '--name-only', ref, '--', ...a.take.map((t) => join(a.dir, t))).split('\0').filter(Boolean), files = all.map((f) => relative(a.dir, f));
  for (const t of a.take) if ((strict || /\.(exe|dll)$|dist$/.test(t)) && !files.some((f) => f === t || f.startsWith(`${t}/`))) throw new Error(`${id} ${version}: ${t} isn't committed`);
  const tmp = join(out, 'tmp'), dir = join(tmp, id);
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  // (Checked out as committed: the same bytes on every computer.)
  const tar = execFileSync('git', ['-c', 'core.autocrlf=false', 'archive', '--format=tar', ref, '--', ...a.take.map((t) => join(a.dir, t)).filter((t) => all.some((f) => f === t || f.startsWith(`${t}/`)))], { cwd: root, maxBuffer: 1 << 30 });
  execFileSync('tar', ['-x', '-C', dir, `--strip-components=${a.dir ? a.dir.split('/').length : 0}`], { input: tar });
  writeFileSync(join(dir, 'forge.json'), JSON.stringify({ name: id, version, files: [...files, 'forge.json'] }, null, 1));
  const file = join(out, name);
  execFileSync('zip', ['-q', '-r', '-X', '-9', file, id], { cwd: tmp });
  rmSync(tmp, { recursive: true });
  const r = { file: name, size: statSync(file).size, sha256: createHash('sha256').update(readFileSync(file)).digest('hex') };
  console.log(`${id} ${version}  ${files.length} files  ${(r.size / 1048576).toFixed(1)} MB`);
  return r;
}

/** This release's files and latest.json. `keep`: it is the real one, so the lists in releases/ are brought up to date. */
function pack(keep = false) {
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  const news = json('releases/news.json'), n = news[0], history = json('releases/history.json'), have = json('releases/versions.json', {}), versions = {}, apps = {};
  for (const [id, a] of Object.entries(APPS)) versions[id] = json(join(a.dir, a.version)).version;
  n.versions = versions;
  n.tag ||= `v${n.date.replaceAll('-', '.')}${news.some((x, i) => i && x.date === n.date) ? `-${news.filter((x) => x.date === n.date).length}` : ''}`;
  for (const [id, version] of Object.entries(versions)) {
    const f = zip(id, version, 'HEAD', `${id}.zip`);
    apps[id] = { version, ...f };
    const list = (have[id] ??= []);
    if (!list.some((v) => v.version === version)) list.push({ version, date: n.date, tag: n.tag, ...f });
  }
  // Every version with what it brought, newest first: from the releases, then from before them.
  for (const id of Object.keys(apps)) {
    const seen = new Map();
    const note = (version, date, notes) => { if (!seen.has(version)) seen.set(version, { version, date, notes }); };
    for (const x of news) if (x.versions?.[id] && x.notes[id]) note(x.versions[id], x.date, x.notes[id]);
    for (const x of history[id] ?? []) note(x.version, x.date, x.notes);
    for (const v of have[id]) { note(v.version, v.date, []); const { tag, file, size, sha256 } = v; Object.assign(seen.get(v.version), { tag, file, size, sha256 }); }
    apps[id].versions = [...seen.values()].sort((a, b) => newer(b.version, a.version));
  }
  const latest = JSON.stringify({ tag: n.tag, date: n.date, apps, news: news.slice(0, 20) }) + '\n';
  writeFileSync(join(out, 'latest.json'), latest);
  if (keep) { writeFileSync(join(root, 'releases/news.json'), JSON.stringify(news, null, 2) + '\n'); put('releases/versions.json', have); }
  return { news, latest };
}

/** A release with these files: made, or brought up to date when an earlier run got half way. */
function release(tag, title, body, files, ...more) {
  const notes = join(out, '..', '.release-notes.md'), gh = (...a) => execFileSync('gh', [...a, '--repo', REPO], { stdio: 'inherit' });
  let there = false; try { execFileSync('gh', ['release', 'view', tag, '--repo', REPO], { stdio: 'ignore' }); there = true; } catch { /* not yet */ }
  writeFileSync(notes, body);
  // (gh keeps a new one a draft until every file is there, so nobody meets half a release.)
  try { if (there) gh('release', 'upload', tag, ...files, '--clobber'); else gh('release', 'create', tag, ...files, '--target', 'main', '--title', title, '--notes-file', notes, ...more); } finally { rmSync(notes); }
}

/** The versions from before the releases that aren't up for download yet. */
function earlier() {
  const have = json('releases/versions.json', {}), files = [];
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  for (const [id, list] of Object.entries(json('releases/history.json'))) for (const h of list) {
    // (The version in use now comes with the release itself.)
    if (!h.commit || (have[id] ?? []).some((v) => v.version === h.version) || h.version === json(join(APPS[id].dir, APPS[id].version)).version) continue;
    const f = zip(id, h.version, h.commit, `${id}-${h.version}.zip`);
    (have[id] ??= []).push({ version: h.version, date: h.date, tag: EARLIER, ...f }); files.push(join(out, f.file));
  }
  if (!files.length) return;
  release(EARLIER, 'Earlier versions', 'The versions from before Forge Studio had releases. The launcher offers them on each app’s page.', files, '--latest=false');
  put('releases/versions.json', have);
}

function publish() {
  if (git('status', '--porcelain', '--untracked-files=no').trim()) throw new Error('Commit your changes first');
  if (git('rev-parse', 'HEAD').trim() !== git('rev-parse', 'origin/main').trim()) throw new Error('Push main first');
  if (json('releases/news.json')[0].tag) throw new Error('Nothing new to release: put a new entry (with an empty tag) at the top of releases/news.json');
  earlier();
  const { news, latest } = pack(true), n = news[0], title = (id) => (id === 'ForgeStudio' ? 'Forge Studio' : id);
  const body = ['**New here?** Download `ForgeStudio.zip`, unpack it into a folder of its own and start `ForgeStudio.exe`: it installs the apps and keeps them up to date.', 'Each app can also be downloaded by itself below. To update one by hand, unpack it over the old folder.', '',
    ...Object.entries(n.notes).flatMap(([id, l]) => [`### ${title(id)} ${n.versions[id]}`, ...l.map((x) => `* ${x}`), ''])].join('\n');
  release(n.tag, `Forge Studio ${n.date}`, body, readdirSync(out).map((f) => join(out, f)));
  writeFileSync(join(root, 'latest.json'), latest);
  git('add', 'latest.json', 'releases');
  git('-c', 'user.name=Claude', '-c', 'user.email=noreply@anthropic.com', 'commit', '-q', '-m', `Release ${n.tag}`);
  git('push', '-q', 'origin', 'HEAD:main');
  console.log(`Released: https://github.com/${REPO}/releases/tag/${n.tag}`);
}
if (what === 'publish') publish(); else if (what === 'pack') { pack(); if (existsSync(out)) console.log(`in ${out}`); } else { console.error('release.mjs pack | publish'); process.exit(2); }
