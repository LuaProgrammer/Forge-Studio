// Canvas engine: scene reuse / pan shift / full redraw, pan shift matches a full redraw, culling hides nothing that
// shows, hit index, and dragging a path segment bends it.
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 900 } });
const page = await browser.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(process.argv[2] ?? 'http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.waitForSelector('.home-page', { timeout: 3000 }).catch(() => {});
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await wait(300);
let fail = 0;
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${ok ? '' : d}`); if (!ok) fail++; };
const W = (f, ...a) => page.evaluate(f, ...a);

await W(() => {
  const a = window.vectorforge, s = a.store, mk = window.vfDev.createNode, L = s.activeLayer;
  for (let i = 0; i < 400; i++) {
    const n = mk({ type: ['rect', 'ellipse', 'star'][i % 3], w: 18, h: 12 });
    n.transform = { ...n.transform, x: (i % 20) * 30 - 40, y: Math.floor(i / 20) * 24 - 30 };
    n.style = { ...n.style, fill: { type: 'solid', color: '#' + ((i * 2654435761) >>> 8 & 0xffffff).toString(16).padStart(6, '0'), alpha: 1 } };
    s.insert(n, L);
  }
  s.commit('art');
  a.canvas.fitArtboard();
});
await wait(200);
const frame = () => W(() => { const c = document.querySelector('canvas.vf-canvas'); const cv = window.vectorforge.canvas; cv.render(); return cv.stats.scene; });
const pixels = () => W(() => { const c = document.querySelector('canvas.vf-canvas'); const x = c.getContext('2d'); return Array.from(x.getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 16 === 0)); });
await frame();
check('A frame with nothing new reuses the scene', (await frame()) === 'reuse');
await W(() => { window.vectorforge.editor.hoverId = Object.keys(window.vectorforge.store.doc.nodes).pop(); });
check('Hover (an overlay) reuses the scene', (await frame()) === 'reuse');
await W(() => { const v = window.vectorforge.editor.viewport; v.panX += 37; v.panY -= 21; });
check('A pan shifts the scene', (await frame()) === 'shift');
const shifted = await pixels();
await W(() => { window.vectorforge.canvas.sceneKey = null; });
check('…a full redraw when asked', (await frame()) === 'full');
const full = await pixels();
let diff = 0; for (let i = 0; i < full.length; i++) if (Math.abs(full[i] - shifted[i]) > 2) diff++;
check('The shifted scene matches a full redraw', diff / full.length < 0.002, `${diff} of ${full.length}`);
// Zoomed in: culled render matches an uncullled one.
await W(() => { const v = window.vectorforge.editor.viewport; v.zoom = 6; v.panX = -300; v.panY = -200; });
await W(() => { window.vectorforge.canvas.sceneKey = null; });
await frame(); const culled = await pixels();
await W(() => { const cv = window.vectorforge.canvas, r = window.vectorforge.editor.renderer, d0 = r.draw.bind(r); r.draw = (c, b, ids, o = {}) => d0(c, b, ids, { ...o, cull: undefined }); cv.sceneKey = null; cv.render(); r.draw = d0; });
const uncull = await pixels();
diff = 0; for (let i = 0; i < uncull.length; i++) if (uncull[i] !== culled[i]) diff++;
check('Culling leaves out only what can\'t be seen', diff === 0, `${diff} pixels differ`);
// An edit redraws.
check('An edit redraws the scene', (await W(() => { const s = window.vectorforge.store, cv = window.vectorforge.canvas; const id = Object.keys(s.doc.nodes).pop(); s.update(id, { transform: { x: 5 } }); cv.render(); return cv.stats.scene; })) === 'full');
// Hit index follows edits.
const hitOk = await W(() => {
  const a = window.vectorforge, s = a.store, id = Object.keys(s.doc.nodes).pop(), n = s.get(id);
  s.update(id, { transform: { x: 2000, y: 2000 } });
  const b = a.editor.hitLeaf({ x: 2000 + 9, y: 2000 + 6 }) === id;
  s.update(id, { transform: { x: 3000 } });
  return b && a.editor.hitLeaf({ x: 2000 + 9, y: 2000 + 6 }) !== id && a.editor.hitLeaf({ x: 3009, y: 2006 }) === id && !!n;
});
check('The hit index follows moved objects', hitOk);
// Segment bending with the Node tool.
const segOk = await W(() => {
  const a = window.vectorforge, s = a.store, mk = window.vfDev.createNode;
  const P = (x, y) => ({ x, y, ix: x, iy: y, ox: x, oy: y, smooth: false });
  const p = mk({ type: 'path', d: [{ closed: false, nodes: [P(100, 100), P(300, 100)] }] });
  p.style = { ...p.style, stroke: { type: 'solid', color: '#000000', alpha: 1 }, strokeWidth: 2 };
  s.insert(p, s.activeLayer); s.setSelection([p.id]); s.commit('line');
  a.editor.setTool('direct'); a.canvas.fitArtboard();
  window.__seg = p.id;
  return true;
});
await wait(200);
const pt = await W(() => { const a = window.vectorforge, sc = a.editor.viewport.toScreen({ x: 200, y: 100 }), r = document.querySelector('canvas.vf-canvas').getBoundingClientRect(); return [r.x + sc.x, r.y + sc.y]; });
await page.mouse.move(...pt); await page.mouse.down(); await page.mouse.move(pt[0], pt[1] + 40, { steps: 8 }); await page.mouse.up(); await wait(150);
const bent = await W(() => { const n = window.vectorforge.store.get(window.__seg); const [a, b] = n.d[0].nodes; return { aoy: a.oy, biy: b.iy, ay: a.y, by: b.y, undo: window.vectorforge.store.past.at(-1).label }; });
check('Dragging a segment bends it (ends stay put, one undo step)', segOk && bent.aoy > 100 && bent.biy > 100 && bent.ay === 100 && bent.by === 100 && bent.undo === 'Bend segment', JSON.stringify(bent));
check('No page errors', errors.length === 0, errors.join('|'));
await browser.close(); process.exit(fail ? 1 : 0);
