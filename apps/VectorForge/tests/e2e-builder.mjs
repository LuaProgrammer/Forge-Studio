// Shape Builder (Inkscape's, reworked): pieces, merge from where the drag starts, remove, in-tool undo / redo, apply on
// Enter and on switching tools, pictures cut into clipped copies, gap closing, lines as outlines, marquee.
// Usage like e2e-smoke.mjs.
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(process.argv[2] ?? 'http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`, extra); };
// Helpers in the page: clear, make shapes, drive the tool with page points.
await page.evaluate(() => {
  const a = window.vectorforge, s = a.store, vf = a.ext;
  window.T = {
    clear() { for (const L of s.childrenOf(null)) for (const c of [...s.childrenOf(L)]) s.remove(c); s.commit('clear'); },
    rect(x, y, w, h, color, extra = {}) { return vf.create('rect', { w, h, x, y, name: color, style: { fill: color === 'none' ? { type: 'none' } : { type: 'solid', color, alpha: 1 }, stroke: { type: 'none' }, ...extra } }); },
    tool() { return a.editor.tools.get('builder'); },
    pi(x, y, o = {}) { return { world: { x, y }, screen: a.editor.viewport.toScreen({ x, y }), alt: !!o.alt, shift: !!o.shift, ctrl: false, button: 0, clicks: 1, native: new MouseEvent('pointermove') }; },
    drag(pts, o) { const t = this.tool(); t.down(this.pi(...pts[0], o)); for (const p of pts.slice(1)) t.move(this.pi(...p, o), true); t.up(this.pi(...pts[pts.length - 1], o)); },
    key(k, o = {}) { return this.tool().key(new KeyboardEvent('keydown', { key: k, ...o })); },
    paths() { return Object.values(s.doc.nodes).filter((n) => n.type === 'path' && n.name === 'Shape'); },
  };
});

// 1 ─ two squares: three pieces; merge from the red one through the overlap
await page.evaluate(() => { T.clear(); const a = T.rect(0, 0, 100, 100, '#ff0000'), b = T.rect(50, 0, 100, 100, '#0000ff'); window.vectorforge.ext.commit('seed'); window.vectorforge.store.setSelection([a, b]); window.vectorforge.editor.setTool('builder'); });
await sleep(100);
let r = await page.evaluate(() => ({ n: T.tool().pieces.length, skip: [...(window.vectorforge.editor.sceneSkip ?? [])].length, fade: window.vectorforge.editor.sceneOpacity }));
check(r.n === 3 && r.skip >= 2 && r.fade === 0.5, 'three pieces, originals hidden, canvas faded to 50%', r);
await page.evaluate(() => T.drag([[20, 50], [75, 50]]));
r = await page.evaluate(() => T.tool().pieces.length);
check(r === 2, 'drag merges two pieces', r);
await page.evaluate(() => window.vectorforge.keys.run('edit.undo'));
r = await page.evaluate(() => T.tool().pieces.length);
await page.evaluate(() => window.vectorforge.keys.run('edit.redo'));
const r2 = await page.evaluate(() => T.tool().pieces.length);
check(r === 3 && r2 === 2, 'undo / redo inside the build', [r, r2]);
await page.screenshot({ path: '/tmp/e2e/builder1.png' });
const cur = await page.evaluate(() => window.vectorforge.editor.currentStyle.fill.color);
await page.evaluate(() => T.key('Enter'));
r = await page.evaluate(() => ({ tool: window.vectorforge.editor.tool.id, cols: T.paths().map((p) => p.style.fill.color).sort(), rects: Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type === 'rect').length }));
check(r.tool === 'select' && r.cols.length === 1 && r.cols[0] === cur && r.rects === 0, 'Enter applies: only the included (merged) piece is built, in the current fill; the untouched one is left out (Inkscape)', { ...r, cur });

// 1b ─ Preferences › Shape Builder › keep untouched pieces: the untouched piece comes along with its own look
await page.evaluate(() => { T.clear(); const a = T.rect(0, 0, 100, 100, '#ff0000'), b = T.rect(50, 0, 100, 100, '#0000ff'); window.vectorforge.ext.commit('seed'); window.vectorforge.store.setSelection([a, b]); T.tool().opts.keepUntouched = true; window.vectorforge.editor.setTool('builder'); T.drag([[20, 50], [75, 50]]); T.key('Enter'); T.tool().opts.keepUntouched = false; });
r = await page.evaluate(() => T.paths().map((p) => p.style.fill.color).sort());
check(r.length === 2 && r.includes('#0000ff') && r.includes(cur), 'Keep untouched on: the untouched piece is built too, with its own fill', r);

// 2 ─ remove with Shift, switching tools applies
await page.evaluate(() => { T.clear(); const a = T.rect(0, 0, 100, 100, '#ff0000'), b = T.rect(50, 0, 100, 100, '#0000ff'); window.vectorforge.ext.commit('seed'); window.vectorforge.store.setSelection([a, b]); window.vectorforge.editor.setTool('builder'); T.drag([[75, 50]], { shift: true }); window.vectorforge.editor.setTool('direct'); });
r = await page.evaluate(() => T.paths().length);
check(r === 2, 'Shift removes the overlap; leaving the tool applies', r);

// 3 ─ Esc cancels
await page.evaluate(() => { T.clear(); const a = T.rect(0, 0, 100, 100, '#ff0000'), b = T.rect(50, 0, 100, 100, '#0000ff'); window.vectorforge.ext.commit('seed'); window.vectorforge.store.setSelection([a, b]); window.vectorforge.editor.setTool('builder'); T.drag([[20, 50], [75, 50]]); T.key('Escape'); });
r = await page.evaluate(() => ({ p: T.paths().length, rects: Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type === 'rect').length, skip: window.vectorforge.editor.sceneSkip }));
check(r.p === 0 && r.rects === 2 && !r.skip, 'Esc cancels and shows the originals again', r);

// 4 ─ a picture cut by a square: clipped copies
await page.evaluate(() => {
  T.clear();
  const a = window.vectorforge, s = a.store;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#3a8'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#fd2'; g.fillRect(16, 16, 32, 32);
  s.doc.assets.testimg = c.toDataURL();
  const rid = T.rect(0, 0, 10, 10, '#000000');
  const img = JSON.parse(JSON.stringify(s.get(rid)));
  Object.assign(img, { id: 'img1', type: 'image', name: 'Photo', w: 200, h: 200, asset: 'testimg', smoothing: true });
  delete img.radius; s.remove(rid); s.insert(img, s.insertionParent());
  const sq = T.rect(50, 50, 100, 100, '#ffffff');
  a.ext.commit('seed'); s.setSelection(['img1', sq]); a.editor.setTool('builder');
});
r = await page.evaluate(() => T.tool().pieces.map((p) => p.img >= 0));
await page.screenshot({ path: '/tmp/e2e/builder-image.png' });
await page.evaluate(() => T.key('Enter'));
const img = await page.evaluate(() => { const s = window.vectorforge.store; return Object.values(s.doc.nodes).filter((n) => n.type === 'group' && n.clip === 'clip').map((g) => g.children.map((c) => s.get(c).type).join('+')); });
check(r.length === 2 && r.every(Boolean) && img.length === 2 && img.every((x) => x === 'image+path'), 'a picture is cut into clipped copies', { r, img });

// 5 ─ gaps: a frame of four bars with 6 px gaps encloses nothing until gaps are closed
const frame = () => page.evaluate(() => { T.clear(); const ids = [T.rect(0, 0, 94, 10, '#222222'), T.rect(100, 0, 10, 94, '#222222'), T.rect(16, 100, 94, 10, '#222222'), T.rect(0, 16, 10, 94, '#222222')]; window.vectorforge.ext.commit('seed'); window.vectorforge.store.setSelection(ids); });
await frame();
r = await page.evaluate(() => { const t = T.tool(); t.opts.gap = 0; window.vectorforge.editor.setTool('builder'); const n = t.pieces.length; T.key('Escape'); return n; });
await frame();
const r3 = await page.evaluate(() => { const t = T.tool(); t.opts.gap = 12; window.vectorforge.editor.setTool('builder'); const n = t.pieces.length; const hole = t.pieceAt({ x: 55, y: 55 }) >= 0; T.key('Escape'); t.opts.gap = 0; return { n, hole }; });
check(r === 4 && r3.n === 5 && r3.hole, 'gap closing finds the area the bars almost enclose', { r, r3 });

// 6 ─ a line (stroke only) cuts a square as an outline; a drag across merges (no Shift box any more)
await page.evaluate(() => {
  T.clear(); const vf = window.vectorforge.ext;
  const sq = T.rect(0, 0, 100, 100, '#00aa00');
  const ln = vf.create('path', { d: 'M50 -20 L50 120', style: { fill: { type: 'none' }, stroke: { type: 'solid', color: '#000000', alpha: 1 }, strokeWidth: 4 } });
  vf.commit('seed'); window.vectorforge.store.setSelection([sq, ln]); window.vectorforge.editor.setTool('builder');
});
r = await page.evaluate(() => T.tool().pieces.length);
await page.evaluate(() => T.drag([[10, 10], [90, 90]]));
const r4 = await page.evaluate(() => T.tool().pieces.length);
await page.evaluate(() => T.key('Escape'));
check(r === 5 && r4 === 3, 'a line cuts the square (outlines on) and a drag across merges', { r, r4 });
// 6b ─ Shift+drag removes what it crosses (no rubber band)
await page.evaluate(() => {
  T.clear(); const vf = window.vectorforge.ext;
  const sq = T.rect(0, 0, 100, 100, '#00aa00');
  const ln = vf.create('path', { d: 'M50 -20 L50 120', style: { fill: { type: 'none' }, stroke: { type: 'solid', color: '#000000', alpha: 1 }, strokeWidth: 4 } });
  vf.commit('seed'); window.vectorforge.store.setSelection([sq, ln]); window.vectorforge.editor.setTool('builder');
  T.drag([[10, 10], [90, 90]], { shift: true });
});
const rm = await page.evaluate(() => { const t = T.tool(); return { all: t.pieces.length, removed: t.pieces.filter((p) => p.removed).length }; });
await page.evaluate(() => T.key('Escape'));
check(rm.all === 5 && rm.removed === 3, 'Shift+drag removes the pieces it crosses', rm);

// 7 ─ the control bar shows the builder's buttons
await page.evaluate(() => { T.clear(); const a = T.rect(0, 0, 100, 100, '#ff0000'), b = T.rect(50, 0, 100, 100, '#0000ff'); window.vectorforge.ext.commit('seed'); window.vectorforge.store.setSelection([a, b]); window.vectorforge.editor.setTool('builder'); });
await sleep(200);
r = await page.evaluate(() => [...document.querySelectorAll('.controlbar .btn')].map((b) => b.textContent).filter((t) => t === 'Apply' || t === 'Cancel'));
await page.screenshot({ path: '/tmp/e2e/builder-bar.png' });
check(r.length === 2, 'control bar: Apply and Cancel', r);
await page.evaluate(() => T.key('Escape'));

// 8 ─ the rest of the canvas fades everywhere (also off the page); pieces gray, picked pieces blue
await page.evaluate(() => {
  T.clear();
  const a = T.rect(100, 100, 200, 200, '#ffffff'), b = T.rect(200, 150, 200, 200, '#ffffff');
  T.rect(-400, 100, 150, 150, '#ff0000'); // off the page, not in the build
  window.vectorforge.ext.commit('seed');
  const ed = window.vectorforge.editor;
  ed.viewport.zoom = 0.6; ed.viewport.panX = 420; ed.viewport.panY = 150; ed.requestRender();
  window.vectorforge.store.setSelection([a, b]);
  T.tool().opts.canvasOpacity = 5; ed.setTool('builder');
});
await sleep(400);
const px = (x, y) => page.evaluate((x, y) => { const c = document.querySelector('canvas.vf-canvas'), k = window.devicePixelRatio || 1, p = window.vectorforge.editor.viewport.toScreen({ x, y }); const d = c.getContext('2d').getImageData(Math.round(p.x * k), Math.round(p.y * k), 1, 1).data; return [...d]; }, x, y);
const red = await px(-325, 175);
check(red[0] - red[1] < 40, 'Canvas 5 %: an object off the page fades too', red);
const piece = await px(150, 150);
check(Math.abs(piece[0] - piece[1]) < 8 && Math.abs(piece[1] - piece[2]) < 8 && piece[0] < 235, 'an untouched piece shows grayed out', piece);
await page.screenshot({ path: '/tmp/e2e/builder-gray.png' });
// Mid-drag: the picked pieces are blue.
await page.evaluate(() => { const t = T.tool(); t.down(T.pi(150, 150)); t.move(T.pi(250, 200), true); window.vectorforge.editor.requestRender(); });
await sleep(250);
const blue = await px(150, 150);
check(blue[2] > blue[0] + 60, 'picked pieces turn blue', blue);
await page.screenshot({ path: '/tmp/e2e/builder-blue.png' });
await page.evaluate(() => { const t = T.tool(); t.up(T.pi(250, 200)); T.key('Escape'); });
console.log(fails ? `${fails} FAILED` : 'all passed', errors.length ? errors : '');
await browser.close();
