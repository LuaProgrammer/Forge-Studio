// Puts what is committed on GitHub as downloads: one zip per app and one for the launcher, plus latest.json, which the
// launcher and the apps read to know what is new.
//   node scripts/release.mjs pack [folder]     only make the files (default: release/)
//   node scripts/release.mjs publish           pack, create the release, then commit and push latest.json
// Write what is new in releases/news.json first (newest on top, "tag" left empty: it is filled in here). The exes must be
// built and committed (npm run exe). GitHub is reached with `gh api`, so `gh` must be signed in.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), [what = 'pack', to = 'release'] = process.argv.slice(2), out = resolve(root, to), REPO = 'LuaProgrammer/Forge-Studio';
const json = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'));
const git = (...a) => execFileSync('git', a, { cwd: root, maxBuffer: 1 << 26 }).toString();

/** What goes into each download: files Git knows, from the app's folder. Never anyone's projects, imports or settings. */
const APPS = {
  VectorForge: { dir: 'apps/VectorForge', version: 'package.json', take: ['VectorForge.exe', 'WebView2Loader.dll', 'README.md'] },
  MotionForge: { dir: 'apps/MotionForge', version: 'package.json', take: ['MotionForge.exe', 'WebView2Loader.dll', 'README.md'] },
  SurfacePaint: { dir: 'apps/SurfacePaint', version: 'app/package.json', take: ['SurfacePaint.exe', 'WebView2Loader.dll', 'README.md', 'app/dist', 'Library/Presets', 'Library/README.txt', 'Model Presets For texture tests', 'Models/README.txt'] },
  ForgeStudio: { dir: '', version: 'hub/package.json', take: ['ForgeStudio.exe', 'WebView2Loader.dll'] },
};

function pack() {
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  const news = json('releases/news.json'), versions = {}, apps = {};
  for (const [id, a] of Object.entries(APPS)) versions[id] = json(join(a.dir, a.version)).version;
  news[0].versions = versions;
  news[0].tag ||= `v${news[0].date.replaceAll('-', '.')}${news.some((n, i) => i && n.date === news[0].date) ? `-${news.filter((n) => n.date === news[0].date).length}` : ''}`;
  for (const [id, a] of Object.entries(APPS)) {
    const files = git('ls-files', '-z', '--', ...a.take.map((t) => join(a.dir, t))).split('\0').filter(Boolean).map((f) => relative(a.dir, f));
    for (const t of a.take) if (!files.some((f) => f === t || f.startsWith(`${t}/`))) throw new Error(`${id}: ${t} isn't committed`);
    const dir = join(out, 'tmp', id);
    for (const f of files) { mkdirSync(dirname(join(dir, f)), { recursive: true }); cpSync(join(root, a.dir, f), join(dir, f)); }
    writeFileSync(join(dir, 'forge.json'), JSON.stringify({ name: id, version: versions[id], files: [...files, 'forge.json'] }, null, 1));
    const zip = join(out, `${id}.zip`);
    execFileSync('zip', ['-q', '-r', '-X', '-9', zip, id], { cwd: join(out, 'tmp') });
    apps[id] = { version: versions[id], file: `${id}.zip`, size: statSync(zip).size, sha256: createHash('sha256').update(readFileSync(zip)).digest('hex') };
    console.log(`${id} ${versions[id]}  ${files.length} files  ${(apps[id].size / 1048576).toFixed(1)} MB`);
  }
  rmSync(join(out, 'tmp'), { recursive: true });
  writeFileSync(join(root, 'releases/news.json'), JSON.stringify(news, null, 2) + '\n');
  const latest = JSON.stringify({ tag: news[0].tag, date: news[0].date, apps, news: news.slice(0, 20) }, null, 1) + '\n';
  writeFileSync(join(out, 'latest.json'), latest);
  return { news, latest };
}

function publish() {
  if (git('status', '--porcelain', '--untracked-files=no').trim()) throw new Error('Commit your changes first');
  if (git('rev-parse', 'HEAD').trim() !== git('rev-parse', 'origin/main').trim()) throw new Error('Push main first');
  if (json('releases/news.json')[0].tag) throw new Error('Nothing new to release: put a new entry (with an empty tag) at the top of releases/news.json');
  const { news, latest } = pack(), n = news[0], title = (id) => (id === 'ForgeStudio' ? 'Forge Studio' : id);
  const body = ['**New here?** Download `ForgeStudio.zip`, unpack it into a folder of its own and start `ForgeStudio.exe`: it installs the apps and keeps them up to date.', 'Each app can also be downloaded by itself below. To update one by hand, unpack it over the old folder.', '',
    ...Object.entries(n.notes).flatMap(([id, l]) => [`### ${title(id)} ${n.versions[id]}`, ...l.map((x) => `* ${x}`), ''])].join('\n');
  const gh = (...a) => JSON.parse(execFileSync('gh', ['api', ...a], { maxBuffer: 1 << 26 }).toString() || '{}');
  // A draft until every file is there, so nobody meets half a release.
  const rel = gh(`repos/${REPO}/releases`, '-f', `tag_name=${n.tag}`, '-f', 'target_commitish=main', '-f', `name=Forge Studio ${n.date}`, '-f', `body=${body}`, '-F', 'draft=true');
  for (const f of readdirSync(out)) { gh('-X', 'POST', `https://uploads.github.com/repos/${REPO}/releases/${rel.id}/assets?name=${f}`, '-H', 'Content-Type: application/octet-stream', '--input', join(out, f)); console.log(`uploaded ${f}`); }
  gh('-X', 'PATCH', `repos/${REPO}/releases/${rel.id}`, '-F', 'draft=false');
  writeFileSync(join(root, 'latest.json'), latest);
  git('add', 'latest.json', 'releases/news.json');
  git('-c', 'user.name=Claude', '-c', 'user.email=noreply@anthropic.com', 'commit', '-q', '-m', `Release ${n.tag}`);
  git('push', '-q', 'origin', 'HEAD:main');
  console.log(`Released: https://github.com/${REPO}/releases/tag/${n.tag}`);
}
if (what === 'publish') publish(); else if (what === 'pack') { pack(); if (existsSync(out)) console.log(`in ${out}`); } else { console.error('release.mjs pack | publish'); process.exit(2); }
