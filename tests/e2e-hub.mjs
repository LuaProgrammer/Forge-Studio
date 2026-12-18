// The launcher from start to end on a made-up computer: a Git copy with a SurfacePaint project in it, and this repository's
// own release (packed for real, with the history's versions) served from this machine. Only what is committed gets packed.
//   (cd hub && npm run build && cd desktop && cargo build -p forge-studio --no-default-features)
//   CHROME=/path/to/chrome node tests/e2e-hub.mjs     SHOTS=/some/folder keeps pictures     WIDTH=1920
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const T = fs.mkdtempSync(join(os.tmpdir(), 'forge-hub-')), F = join(T, 'feed'), git = (...a) => execFileSync('git', a, { stdio: 'ignore' });
// `gh` that puts a release's files into a folder instead of on GitHub.
fs.mkdirSync(F); fs.mkdirSync(join(T, 'bin'));
fs.writeFileSync(join(T, 'bin/gh'), `#!/bin/sh\n[ "$2" = view ] && exit 1\ntag="$3"; mkdir -p "${F}/$tag"; shift 3\nfor f in "$@"; do case "$f" in /*.zip|/*.json) cp "$f" "${F}/$tag/";; esac; done\n`, { mode: 0o755 });
git('clone', '-q', '--bare', 'file://' + root, join(T, 'origin.git')); git('clone', '-q', 'file://' + join(T, 'origin.git'), join(T, 'copy'));
// (Nothing is up for download yet on this made-up GitHub, and there is something to release.)
const inCopy = (f) => join(T, 'copy', f), news = JSON.parse(fs.readFileSync(inCopy('releases/news.json'), 'utf8'));
fs.writeFileSync(inCopy('releases/versions.json'), '{}\n'); news[0].tag = ''; fs.writeFileSync(inCopy('releases/news.json'), JSON.stringify(news, null, 2) + '\n');
git('-C', join(T, 'copy'), '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'Nothing released yet'); git('-C', join(T, 'copy'), 'push', '-q', 'origin', 'HEAD:main');
execFileSync('node', ['scripts/release.mjs', 'publish'], { cwd: join(T, 'copy'), stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PATH: join(T, 'bin') + ':' + process.env.PATH } });
fs.copyFileSync(join(T, 'copy/latest.json'), join(F, 'latest.json'));
const feed = JSON.parse(fs.readFileSync(join(F, 'latest.json'), 'utf8')), now = (id) => feed.apps[id].version;
const web = http.createServer((q, r) => { const f = join(F, decodeURIComponent(q.url.split('?')[0])); fs.existsSync(f) && fs.statSync(f).isFile() ? fs.createReadStream(f).pipe(r) : (r.statusCode = 404, r.end()); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const C = join(T, 'pc/Forge-Studio'), G = C + '/apps/SurfacePaint/', R = join(T, 'pc/Forge Studio Apps') + '/';
fs.mkdirSync(C + '/.git', { recursive: true }); fs.mkdirSync(G + 'Projects', { recursive: true });
fs.writeFileSync(G + 'Projects/Head.sfp', 'x'); fs.writeFileSync(G + 'settings.json', JSON.stringify({ recentProjects: [G + 'Projects/Head.sfp'] }));
const sv = spawn(process.env.HUB ?? join(root, 'hub/desktop/target/debug/ForgeStudio'), ['--serve'], { env: { ...process.env, FORGE_ROOT: C, FORGE_DATA: join(T, 'data'), HOME: T, XDG_CONFIG_HOME: join(T, '.config'), FORGE_FEED: `http://127.0.0.1:${web.address().port}`, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' } });
const url = await new Promise((r) => sv.stdout.on('data', (d) => { const m = /http\S+/.exec(d); m && r(m[0]); }));
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'] }), p = await b.newPage();
await p.setViewport({ width: +(process.env.WIDTH ?? 1280), height: 860 });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, x); };
p.on('pageerror', (e) => check('no error on the page', false, e.message));
const until = async (f, n = 200) => { for (let i = 0; i < n; i++) { if (await f()) return true; await wait(100); } return false; };
const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `hub-${n}.png`) });
const ver = (id) => { try { return JSON.parse(fs.readFileSync(R + id + '/forge.json', 'utf8')).version; } catch { return null; } };
const btn = (t, within = '') => p.evaluate((t, w) => { const x = [...document.querySelectorAll((w ? w + ' ' : '') + 'button')].find((x) => x.textContent.trim() === t && !x.disabled); x?.click(); return !!x; }, t, within);
await p.goto(url); await until(() => p.evaluate(() => [...document.querySelectorAll('button')].some((x) => x.textContent === 'Install all four'))); await shot('first');

check('a Git copy installs beside itself',await p.evaluate(()=>document.querySelector('.foot .path').textContent)===R.slice(0,-1));
check('install all',await btn('Install all four'));
check('all four installed',await until(()=>ver('VectorForge') === now('VectorForge') && ver('MotionForge') === now('MotionForge') && ver('SurfacePaint') === now('SurfacePaint') && ver('ClipForge') === now('ClipForge')));
await wait(900);
await shot('home');
check('SurfacePaint: the projects came along, the settings point at them',fs.existsSync(R+'SurfacePaint/Projects/Head.sfp')&&JSON.parse(fs.readFileSync(R+'SurfacePaint/settings.json')).recentProjects[0]===R+'SurfacePaint/Projects/Head.sfp'&&fs.existsSync(G+'Projects/Head.sfp'));
await p.evaluate(()=>document.querySelectorAll('.app')[2].click());
await wait(400);
await shot('page');
check('its page: the versions, newest first',await p.evaluate(()=>[...document.querySelectorAll('.log-h b')].map(x=>x.textContent).join())=== feed.apps.SurfacePaint.versions.map((v) => v.version).join());
await p.evaluate(()=>[...document.querySelectorAll('.log-e')].find(x=>x.querySelector('b').textContent==='0.6.0').querySelector('button').click());
await wait(200);
await shot('go-back');
check('going back asks first',ver('SurfacePaint')===now('SurfacePaint')&&await btn('Go back','.ask'));
check('gone back',await until(()=>ver('SurfacePaint')==='0.6.0'));
await wait(700);
check('and says there is an update',await p.evaluate(()=>/ is out/.test(document.querySelector('.page-h').textContent)));
check('uninstall asks',await btn('Uninstall'));
await wait(150);
await shot('uninstall');
await btn('Uninstall','.ask');
check('uninstalled, your things kept',await until(()=>!fs.existsSync(R+'SurfacePaint/SurfacePaint.exe')&&!fs.existsSync(R+'SurfacePaint/app'))&&fs.existsSync(R+'SurfacePaint/Projects/Head.sfp'));
await wait(600);
await shot('gone');
check('install again',await btn('Install'));
check('back with everything',await until(()=>ver('SurfacePaint')===now('SurfacePaint'))&&fs.existsSync(R+'SurfacePaint/Projects/Head.sfp'));
await wait(600);
await btn('‹ Back');
await p.evaluate(()=>document.querySelectorAll('.app')[0].click());
await wait(300);
check('older entries on demand',await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(x=>/older entries/.test(x.textContent));b?.click();return !!b})&&await p.evaluate(()=>document.querySelectorAll('.log-e').length)===feed.apps.VectorForge.versions.length);
await btn('Uninstall');
await wait(100);
await btn('Uninstall','.ask');
check('VectorForge: nothing left behind',await until(()=>!fs.existsSync(R+'VectorForge')));
sv.stdin.write('open forgestudio://update/MotionForge.update\n');
await wait(1200);
await p.keyboard.press('Escape');
await wait(200);
check('Esc goes back to the start',await p.evaluate(()=>document.querySelectorAll('.app').length)===4);
await b.close(); sv.kill(); web.close(); fs.rmSync(T, { recursive: true, force: true }); console.log(bad?bad+' FAILED':'ALL PASSED');process.exit(bad ? 1 : 0)
