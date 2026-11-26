import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://localhost:5199/', { waitUntil: 'networkidle0', timeout: 120000 });
await page.evaluate(async () => { localStorage.clear(); const r = await navigator.storage.getDirectory(); for await (const [n] of r.entries()) await r.removeEntry(n, { recursive: true }); });
await page.reload({ waitUntil: 'networkidle0' });
const W = (fn, ...a) => page.evaluate(fn, ...a); const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
await W(() => { const a = window.vectorforge; if (a.docs.home) a.docs.switchTo(a.docs.index); }); await wait(800);
// Add effects: panel's main fill gets an offset; add an extra stroke with transform, and a text
await W(() => {
  const a = window.vectorforge, s = a.store;
  const p = Object.values(s.doc.nodes).find((n) => n.name === 'Panel');
  s.update(p.id, { style: { ...p.style, strokeWidth: 6, stroke: { type: 'solid', color: '#ff3355', alpha: 1 }, strokeFx: [{ id: 'a', kind: 'offset', on: true, distance: 14 }], strokes: [{ paint: { type: 'solid', color: '#ffaa00', alpha: 1 }, fx: [{ id: 'b', kind: 'transform', on: true, dx: 20, dy: 20, scale: 100, rotate: 0 }] }] } });
  s.emit('change'); s.commit('fx');
  s.setSelection([p.id]);
});
await wait(600);
await page.screenshot({ path: '/tmp/vfcheck/fx1.png' });
// open the fx rows
await W(() => document.querySelectorAll('.pl-tw:not([disabled])').forEach((b) => b.click())); await wait(500);
await page.screenshot({ path: '/tmp/vfcheck/fx2.png' });
console.log('fx rows:', await W(() => document.querySelectorAll('.pl-fxrow').length), 'cap/corner selects:', await W(() => [...document.querySelectorAll('.prow, .row')].filter((r) => /^(Cap|Corner)/.test(r.textContent.trim())).length));
// PDF / other formats
const out = await W(async () => {
  const ed = window.vectorforge.editor;
  const toB64 = async (b) => { const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
  const pdf = await (await import('/src/io/pdf-export.ts')).exportPDF(ed, {});
  const f = await import('/src/io/formats.ts');
  const r = (await import('/src/io/png-export.ts')).renderRaster(ed, { scale: 0.5, bleed: false });
  const svg = (await import('/src/io/svg-export.ts')).exportSVG(ed.store, {});
  return { pdf: await toB64(pdf), bmp: await toB64(f.encodeBMP(r.pixels, r.width, r.height)), tif: await toB64(f.encodeTIFF(r.pixels, r.width, r.height)), ico: await toB64(await f.encodeICO(r.canvas)), svgz: await toB64(await f.encodeSVGZ(svg)), svg };
});
for (const [k, ext] of [['pdf', 'pdf'], ['bmp', 'bmp'], ['tif', 'tif'], ['ico', 'ico'], ['svgz', 'svgz']]) writeFileSync(`/tmp/vfcheck/out.${ext}`, Buffer.from(out[k], 'base64'));
writeFileSync('/tmp/vfcheck/out.svg', out.svg);
console.log('errors', errors);
await browser.close();
