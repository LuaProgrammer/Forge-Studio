// Linked files in VectorForge (File › Place Linked File…), through the real desktop server (packages/desktop/shell,
// run without a window): place an SVG linked, change the file on disk, and the copy updates by itself, keeping its own
// position; Properties shows the Linked file section; Unlink stops following.
// Needs the server built:  cargo build --release --manifest-path apps/VectorForge/desktop/Cargo.toml -p vectorforge --no-default-features
//   CHROME=/path/to/chrome node tests/e2e-linked.mjs     SHOTS=/some/folder
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
const dir = mkdtempSync(join(tmpdir(), 'forge-linked-')), svg = join(dir, 'badge.svg'), answers = join(dir, 'dialog.txt');
const draw = (fill, w) => writeFileSync(svg, `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect x="10" y="10" width="${w}" height="80" fill="${fill}"/></svg>`);
draw('#ff0000', 120); writeFileSync(answers, `${svg}\n`);
const exe = join(root, 'apps/VectorForge/desktop/target/release/VectorForge');
const srv = spawn(exe, ['--serve'], { env: { ...process.env, FORGE_DIALOG: answers, FORGE_DATA: join(dir, 'data'), HOME: dir }, stdio: ['pipe', 'pipe', 'pipe'] });
let url = ''; srv.stdout.on('data', (d) => { const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+\/?\S*/); if (m && !url) url = m[0]; }); srv.stderr.on('data', (d) => { const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+\/?\S*/); if (m && !url) url = m[0]; });
for (let i = 0; i < 40 && !url; i++) await wait(250);
if (!url) url = 'http://127.0.0.1:37421/';
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'] });
const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 300)));
await p.setViewport({ width: 1400, height: 900 });
await p.goto(url, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 80 && !(await p.evaluate(() => !!window.vectorforge?.keys).catch(() => false)); i++) await wait(500);
await wait(1500);
await p.evaluate(() => { const v = window.vectorforge; if (!v.docs.count) v.keys.run('file.new'); else v.docs.switchTo(0); }); await wait(1200);
check('the page talks to the desktop server', await p.evaluate(() => !!window.__FORGE__));
await p.evaluate(() => window.vectorforge.keys.run('file.placeLinked')); await wait(2500);
const linked = () => p.evaluate(() => { const s = window.vectorforge.store; const g = Object.values(s.doc.nodes).find((n) => n.libLink?.item?.startsWith('file:')); if (!g) return null; const kid = s.get(g.children[0]); return { id: g.id, x: g.transform.x, kids: g.children.length, fill: JSON.stringify(kid?.style?.fill ?? '').match(/#[0-9a-f]{6}/i)?.[0], w: kid?.width ?? kid?.w }; });
let g = await linked();
check('Place Linked File places the file as a linked group', !!g && g.kids > 0 && /ff0000/i.test(g.fill ?? ''), JSON.stringify(g));
await p.evaluate((id) => { const s = window.vectorforge.store; s.update(id, { transform: { ...s.get(id).transform, x: s.get(id).transform.x + 50 } }); s.commit('move'); }, g?.id); await wait(300);
const movedX = (await linked())?.x;
if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, 'linked-before.png') });
await wait(1100); draw('#0000ff', 160);
let ok = false; for (let i = 0; i < 20 && !ok; i++) { await wait(500); g = await linked(); ok = /0000ff/i.test(g?.fill ?? ''); }
check('changing the file updates the linked copy by itself', ok, JSON.stringify(g));
check('the copy keeps its own position', g?.x === movedX, JSON.stringify([g?.x, movedX]));
const props = await p.evaluate(() => [...document.querySelectorAll('.vsec .vsec-t')].map((x) => x.textContent));
check('Properties shows the Linked file section', props.includes('Linked file'), JSON.stringify(props));
if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, 'linked-after.png') });
await p.evaluate(() => [...document.querySelectorAll('.vsec button')].find((x) => x.textContent === 'Unlink')?.click()); await wait(500);
await wait(1100); draw('#00ff00', 90); await wait(4000); g = await p.evaluate(() => { const s = window.vectorforge.store; return Object.values(s.doc.nodes).some((n) => n.libLink?.item?.startsWith('file:')); });
check('Unlink stops following the file', !g);
check('no errors', !errs.length, errs.join('\n'));
await b.close(); srv.kill(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
