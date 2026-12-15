// Canvas benchmark: N shapes; full render, zoomed-in render (culling), commit, undo, hit test, a 60-move drag, memory.
// Usage: node tests/bench-canvas.mjs [N]   (prints JSON)
import puppeteer from 'puppeteer-core';
const N = +(process.argv[2] ?? 6000);
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--enable-precise-memory-info'], defaultViewport: { width: 1500, height: 900 } });
const page = await browser.newPage();
await page.goto('http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await new Promise((r) => setTimeout(r, 400));
const out = await page.evaluate(async (N) => {
  const a = window.vectorforge, s = a.store, ed = a.editor, cv = a.canvas, mk = window.vfDev.createNode;
  const L = s.activeLayer;
  for (let i = 0; i < N; i++) {
    const t = ['rect', 'ellipse', 'star'][i % 3];
    const n = mk({ type: t, w: 20, h: 14 });
    n.transform.x = (i % 100) * 26; n.transform.y = Math.floor(i / 100) * 20;
    n.style = { ...n.style, fill: { type: 'solid', color: `hsl(${i % 360},70%,50%)`.replace(/hsl.*/, '#' + ((i * 2654435761) >>> 8 & 0xffffff).toString(16).padStart(6, '0')), alpha: 1 }, strokeWidth: 1 };
    s.doc.nodes[n.id] = n; n.parent = L; s.doc.nodes[L].children.push(n.id);
  }
  s.emit('structure'); s.commit('bench');
  const time = (f, k = 5) => { f(); const t0 = performance.now(); for (let i = 0; i < k; i++) f(); return +((performance.now() - t0) / k).toFixed(2); };
  const r = {};
  ed.viewport.fit({ x: 0, y: 0, w: 2600, h: N / 100 * 20 }, 20);
  r.renderAll = time(() => { cv.sceneKey = null; cv.render(); });
  r.overlayOnly = time(() => cv.render());
  r.panFrameWhole = time(() => { ed.viewport.panX += 7; cv.render(); }, 10);
  ed.viewport.zoom = 8; ed.viewport.panX = -400; ed.viewport.panY = -400;
  r.renderZoomed = time(() => { cv.sceneKey = null; cv.render(); });
  r.panFrameZoomed = time(() => { ed.viewport.panX += 7; ed.viewport.panY += 3; cv.render(); }, 10);
  const ids = Object.keys(s.doc.nodes).filter((id) => s.get(id).type !== 'layer');
  let k = 0;
  r.commit = time(() => { s.update(ids[k++ % ids.length], { transform: { x: 5 + k } }, true); s.commit('m'); }, 10);
  r.undo = time(() => { s.undo(); }, 5);
  r.redo = time(() => { s.redo(); }, 5);
  r.hit = time(() => ed.hitLeaf({ x: 1300, y: 300 }), 20);
  // A drag: 60 moves of one object, each emitting change and committing at the end.
  const id = ids[10];
  const t0 = performance.now();
  for (let i = 0; i < 60; i++) { s.update(id, { transform: { x: 100 + i } }); }
  s.commit('drag'); s.flushFrame?.();
  r.drag60 = +(performance.now() - t0).toFixed(2);
  r.historyChars = s.historyChars ? s.historyChars() : s.past.reduce((n, x) => n + (x.data?.length ?? 0), 0);
  r.heapMB = performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null;
  return r;
}, N);
console.log(JSON.stringify({ N, ...out }));
await browser.close();
