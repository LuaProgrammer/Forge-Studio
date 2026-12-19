// The launcher opening a file in an app from a link (ClipForge's Edit in MotionForge sends
// forgestudio://edit/MotionForge/<the path's UTF-8 bytes in hex>.edit). The launcher runs without Windows (--serve); the
// link arrives as Windows would hand it over, at start and to the running launcher, and the page asks its `start` job to
// start MotionForge with that file (caught here: nothing is installed on this made-up computer).
//   (cd hub && npm run build && cd desktop && cargo build -p forge-studio --no-default-features)
//   CHROME=/path/to/chrome node tests/e2e-hublinks.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
const T = fs.mkdtempSync(join(os.tmpdir(), 'forge-links-')), file = join(T, 'Mein Logo – intro.mfproj');
fs.writeFileSync(file, '{}'); fs.mkdirSync(join(T, 'copy/.git'), { recursive: true });
const link = `forgestudio://edit/MotionForge/${Buffer.from(file, 'utf8').toString('hex')}.edit`;
const sv = spawn(process.env.HUB ?? join(root, 'hub/desktop/target/debug/ForgeStudio'), ['--serve', link], { env: { ...process.env, FORGE_ROOT: join(T, 'copy'), FORGE_DATA: join(T, 'data'), HOME: T, FORGE_FEED: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' } });
const url = await new Promise((r) => sv.stdout.on('data', (d) => { const m = /http\S+/.exec(d); m && r(m[0]); }));
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'] }), p = await b.newPage();
const starts = [];
await p.setRequestInterception(true);
p.on('request', (r) => { const u = new URL(r.url()); const q = new URLSearchParams(r.postData() ?? ''); const get = (k) => u.searchParams.get(k) ?? q.get(k); if (u.pathname.includes('job/hub') && get('do') === 'start') { starts.push([get('id'), get('file')]); void r.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); } else void r.continue(); });
await p.goto(url); await wait(3000);
check('a link the launcher was started with opens the file in MotionForge', starts.some(([id, f]) => id === 'MotionForge' && f === file), JSON.stringify(starts));
starts.length = 0;
sv.stdin.write(`open ${link}\n`); await wait(3000);
check('so does one handed to the launcher while it runs', starts.some(([id, f]) => id === 'MotionForge' && f === file), JSON.stringify(starts));
sv.stdin.write(`open forgestudio://edit/Nothing/${Buffer.from(file).toString('hex')}.edit\n`); await wait(1500);
check('a link for an app that isn’t one of the suite does nothing', !starts.some(([id]) => id === 'Nothing'), JSON.stringify(starts));
await b.close(); sv.kill();
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
