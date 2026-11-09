// Properties and on-screen parts of the extra painting tools: projection (stencil), clone, smudge and particles.
import { S, S0 } from '../core/state';
import { view, requestRender } from '../core/core';
import { PT } from './stroke';
import { PARTICLE_PRESETS, presetSettings, normalizeParticle } from './particlepresets';
import { getTex } from '../core/textures';
import { library } from '../io/library';
import { api } from '../io/api';
import { bus, h } from '../util';
import { slider, toggleRow, seg, section, note, tips, keyRows, btn, sub } from '../ui/widgets';

import { ASSET_MIME } from '../layers/layerspanel';
import { icon } from '../ui/icons';

const pct = (v: number) => Math.round(v * 100) + '';

// ---------------------------------------------------------------- projection image
interface Img { id: string; name: string; url: string }
function images(): Img[] {
  const ix = library.index; if (!ix) return [];
  const out: Img[] = [];
  for (const d of ix.decals || []) out.push({ id: d.id, name: d.name, url: api.libUrl(d.path) });
  for (const m of ix.materials || []) { const c = (m.maps as any).color || (m.maps as any).basecolor || (m.maps as any).albedo; if (c) out.push({ id: m.id + ':color', name: m.name, url: api.libUrl(c) }); }
  for (const a of ix.alphas || []) out.push({ id: a.id, name: a.name, url: api.libUrl(a.path) });
  return out;
}
export function setStencilImage(im: Img | null) {
  S.stencil.url = im?.url || null; S.stencil.id = im?.id || null; S.stencil.name = im?.name || '';
  if (im) getTex(im.url);
  bus.emit('stencil'); bus.emit('layer-props');
}
function stencilSections(rerender: () => void): HTMLElement[] {
  const P = S.stencil; const cur = P.url;
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/bmp', hidden: true }) as HTMLInputElement;
  file.addEventListener('change', () => { const f = file.files?.[0]; if (f) setStencilImage({ id: 'file:' + f.name, name: f.name, url: URL.createObjectURL(f) }); });
  const slot = h('div.slot' + (cur ? '' : '.empty'), { title: 'Drop a decal or material from the assets here' },
    h('span.slot-thumb', {}, cur ? h('img', { src: cur, alt: '' }) : h('span', { html: icon('projection', 18) })),
    h('div.slot-text', {}, h('div.slot-name', { text: cur ? P.name : 'No image' }), h('div.slot-sub', { text: cur ? 'Painted through the brush, as you see it on screen' : 'Pick one below or load a file' })),
    cur ? btn('Clear', () => setStencilImage(null), 'small ghost') : '');
  slot.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes(ASSET_MIME)) { e.preventDefault(); slot.classList.add('drop'); } });
  slot.addEventListener('dragleave', () => slot.classList.remove('drop'));
  slot.addEventListener('drop', (e) => { slot.classList.remove('drop'); const id = e.dataTransfer?.getData(ASSET_MIME) || ''; const im = images().find((x) => x.id === id || x.id === id + ':color'); if (im) { e.preventDefault(); setStencilImage(im); } });
  const list = images();
  const grid = list.length ? h('div.agrid', {}, ...list.slice(0, 120).map((a) => h('button.acell' + (P.id === a.id ? '.on' : ''), { type: 'button', title: a.name, onclick: () => setStencilImage(a) }, h('img', { src: a.url, alt: '', loading: 'lazy', onerror: (ev: Event) => (ev.target as HTMLElement).parentElement?.remove() })))) : note('Put images in <span class="mono">Library\\Decals</span>, or load a file.', 'dim');
  return [
    section('Projection', [
      tips(['Base color comes from the image; the other channels from the material tab.'], 'The image sits over the 3D view; painting puts it on the model where the brush goes.'), keyRows([['S+left drag', 'Move the image'], ['S+right drag', 'Scale it'], ['S+middle drag', 'Turn it']]),
      slot, h('div.row', {}, btn('Load an image file…', () => file.click(), 'small'), file), grid,
      sub('Placement'),
      slider({ label: 'Scale', min: 0.05, max: 3, def: S0.stencil.scale, get: () => P.scale, set: (v) => { P.scale = v; bus.emit('stencil'); }, fmt: (v) => v.toFixed(2) + '×' }),
      slider({ label: 'Rotation', min: -180, max: 180, step: 1, def: 0, get: () => P.rot, set: (v) => { P.rot = v; bus.emit('stencil'); }, fmt: (v) => Math.round(v) + '°' }),
      slider({ label: 'Show on screen', min: 0, max: 1, def: S0.stencil.show, get: () => P.show, set: (v) => { P.show = v; bus.emit('stencil'); }, fmt: pct, title: 'How strongly the image shows over the view (painting is not affected)' }),
      toggleRow('Hide the image while painting', () => P.hidden, (v) => { P.hidden = v; bus.emit('stencil'); }),
      h('div.row', {}, btn('Center it', () => { P.x = 0.5; P.y = 0.5; P.rot = 0; bus.emit('stencil'); rerender(); }, 'small ghost')),
    ], { id: 'stencil' }),
  ];
}

/** The image over the 3D view while the projection tool is on (clipped to the view). */
let wrap: HTMLElement | null = null; let overlay: HTMLImageElement | null = null; let raf = 0;
export function mountStencilOverlay() {
  overlay = h('img.stencil-ov', { alt: '', draggable: 'false' }) as HTMLImageElement;
  wrap = h('div.stencil-wrap', { hidden: true }, overlay); document.body.appendChild(wrap);
  let lastW = 0, lastH = 0, lastL = 0, lastT = 0;
  const upd = () => {
    const P = S.stencil; const on = S.tool === 'stencil' && !!P.url && S.mode !== 'bake' && !P.hidden;
    wrap!.hidden = !on; if (!on) { cancelAnimationFrame(raf); raf = 0; return; }
    if (overlay!.getAttribute('src') !== P.url) overlay!.src = P.url!;
    const r = view.rect3D(); lastW = r.width; lastH = r.height; lastL = r.left; lastT = r.top;
    Object.assign(wrap!.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    const hgt = P.scale * r.height; const asp = overlay!.naturalWidth ? overlay!.naturalWidth / overlay!.naturalHeight : 1;
    Object.assign(overlay!.style, { left: P.x * r.width - (hgt * asp) / 2 + 'px', top: (1 - P.y) * r.height - hgt / 2 + 'px', width: hgt * asp + 'px', height: hgt + 'px', opacity: String(P.show), transform: `rotate(${-P.rot}deg)` });
    if (!raf) { const loop = () => { raf = requestAnimationFrame(loop); const rr = view.rect3D(); if (rr.width !== lastW || rr.height !== lastH || rr.left !== lastL || rr.top !== lastT) upd(); }; raf = requestAnimationFrame(loop); }
  };
  overlay.addEventListener('load', upd);
  for (const ev of ['stencil', 'tool', 'mode', 'workspace']) bus.on(ev, upd);
  addEventListener('resize', upd);
  upd();
}

// ---------------------------------------------------------------- per tool
export function paintToolSections(rerender: () => void): HTMLElement[] {
  if (S.tool === 'stencil') return stencilSections(rerender);
  if (S.tool === 'clone') return [section('Clone', [
    tips(['<b>Ctrl+click</b> the model to choose where to copy from.', 'Then paint: what is under the source point (all the layers, as you see it) is copied to where you paint.', 'It works in texture space, so source and target should be on similar UV islands.']),
    toggleRow('Aligned', () => S.clone.aligned, (v) => { S.clone.aligned = v; }, 'On: the source moves with you between strokes. Off: every stroke starts again from the source point.'),
    note(PT.cloneSrc ? 'Source set.' : 'No source yet.', PT.cloneSrc ? 'ok-t' : 'warn-t'),
    PT.cloneSrc ? h('div.row', {}, btn('Forget the source', () => { PT.cloneSrc = null; PT.cloneOff = null; bus.emit('tool'); rerender(); }, 'small ghost')) : null,
  ].filter(Boolean) as HTMLElement[], { id: 'clone' })];
  if (S.tool === 'smudge') return [section('Smudge', [
    note('Smears the paint of the selected layer (or mask) along the stroke. The brush size, hardness and alpha shape the smear.', 'dim'),
    slider({ label: 'Strength', min: 0.05, max: 1, def: S0.smudge.strength, get: () => S.smudge.strength, set: (v) => { S.smudge.strength = v; }, fmt: pct }),
  ], { id: 'smudge' })];
  if (S.tool === 'particle') return particleSections(rerender);
  return [];
}
export const _r = requestRender;

// ---------------------------------------------------------------- physical particle brush (emitter → receiver)
const pctf = (v: number) => Math.round(v * 100) + '%';
const x2 = (v: number) => v.toFixed(2);
function particleSections(rerender: () => void): HTMLElement[] {
  const P = normalizeParticle(S.particle as any);
  const D = presetSettings(P.preset);
  const S2 = (label: string, k: keyof typeof P, min: number, max: number, o: { step?: number; fmt?: (v: number) => string; curve?: 'log' | number; title?: string } = {}) =>
    slider({ label, min, max, step: o.step ?? 0.01, def: D[k] as number, curve: o.curve, fmt: o.fmt, title: o.title, get: () => P[k] as number, set: (v) => { (P as any)[k] = v; } });
  const pick = (id: string) => { const keep = { size: P.size, gravity: P.gravity }; Object.assign(P, presetSettings(id), keep); rerender(); };
  const grid = h('div.pp-grid', {}, ...PARTICLE_PRESETS.map((p) => {
    const b = h('button.pp-it' + (p.id === P.preset ? '.on' : ''), { type: 'button', title: p.tip }, h('span.pp-ic', { html: icon(PP_ICON[p.id] || 'particle', 18) }), h('span', { text: p.name }));
    b.addEventListener('click', () => pick(p.id)); return b;
  }));
  const beh = P.behave;
  return [
    section('Physical brush', [
      tips(['An <b>emitter</b> throws particles: from the camera, from above, off the surface or right on it.', 'When they reach the model, a <b>receiver</b> takes over and paints as it flows, sticks, bounces, crawls or spreads.', 'They keep going after you let go.'], 'Like Substance’s physical brushes:'),
      grid,
      h('div.row', {}, btn('Restore preset defaults', () => pick(P.preset), 'small ghost')),
      S2('Particle size', 'size', 0.05, 2, { fmt: (v) => v.toFixed(2) + '×', title: 'Relative to the brush size' }),
      S2('Amount', 'rate', 1, 400, { step: 1, curve: 'log', fmt: (v) => Math.round(v) + ' /s', title: 'Particles emitted per second while you hold the button' }),
    ], { id: 'particle' }),
    section('Emitter', [
      seg([{ v: 'camera', l: 'Camera', title: 'Shot from the camera towards the brush' }, { v: 'above', l: 'Above', title: 'Dropped from above the brush (against gravity)' }, { v: 'normal', l: 'Surface', title: 'Flicked off the surface around the brush' }, { v: 'surface', l: 'On surface', title: 'Born on the surface under the brush' }], () => P.emit, (v) => { P.emit = v; rerender(); }, 'Emits from'),
      P.emit !== 'surface' ? S2('Speed', 'speed', 0, 6, { curve: 1.6, fmt: x2, title: 'Model sizes per second' }) : null,
      P.emit === 'camera' || P.emit === 'above' ? S2('Spawn distance', 'distance', 0, 1, { fmt: pctf, title: 'How far from the surface they start, as a share of the model size' }) : null,
      P.emit === 'camera' || P.emit === 'above' ? S2('Spawn angle', 'cone', 0, 90, { step: 0.5, fmt: (v) => v.toFixed(0) + '°', title: 'Cone the particles are thrown into' }) : null,
      P.emit !== 'surface' ? S2('Direction randomness', 'dirRand', 0, 1, { fmt: pctf }) : null,
      S2('Spread', 'spread', 0, 4, { fmt: (v) => v.toFixed(2) + '×', title: 'Area they start from, relative to the brush' }),
      P.emit !== 'surface' ? S2('Flight life', 'flightLife', 0.1, 10, { curve: 'log', fmt: (v) => v.toFixed(1) + ' s', title: 'Particles that hit nothing in this time disappear' }) : null,
      P.emit !== 'surface' ? S2('Air drag', 'drag', 0, 5, { curve: 2, fmt: x2 }) : null,
      P.emit !== 'surface' ? S2('Turbulence power', 'turb', 0, 5, { curve: 2, fmt: x2 }) : null,
      P.emit !== 'surface' && P.turb > 0 ? S2('Turbulence scale', 'turbScale', 0.05, 5, { curve: 'log', fmt: x2 }) : null,
    ].filter(Boolean) as HTMLElement[], { id: 'p-emitter' }),
    section('Receiver', [
      seg([{ v: 'flow', l: 'Flow', title: 'Runs over the surface with gravity: leaks, rain streaks' }, { v: 'stick', l: 'Stick', title: 'Paints once where it lands: splats, sand' }, { v: 'bounce', l: 'Bounce', title: 'Bounces a few times, painting each hit: sparks' }, { v: 'crawl', l: 'Crawl', title: 'Moves its own way over the surface and can branch: veins, cracks, burns' }, { v: 'grow', l: 'Grow', title: 'Stays and spreads: puddles' }], () => P.behave, (v) => { P.behave = v; rerender(); }, 'On impact'),
      beh !== 'stick' && beh !== 'bounce' ? S2('Life', 'life', 0.1, 15, { curve: 'log', fmt: (v) => v.toFixed(1) + ' s' }) : null,
      beh === 'flow' ? S2('Friction', 'friction', 0, 1, { fmt: x2, title: 'Higher stops the flow sooner (shorter runs)' }) : null,
      beh === 'flow' ? S2('Surface wander', 'surfTurb', 0, 1.5, { fmt: x2, title: 'Wobble while flowing' }) : null,
      beh === 'flow' ? S2('Drop off overhangs', 'fallOff', 0, 1, { fmt: (v) => (v >= 1 ? 'never' : pctf(1 - v)), title: 'How readily drops leave faces that hang over (and fall to what is below)' }) : null,
      beh === 'bounce' ? S2('Bounces', 'bounces', 0, 10, { step: 1, fmt: (v) => String(Math.round(v)) }) : null,
      beh === 'bounce' ? S2('Bounciness', 'restitution', 0, 1, { fmt: pctf }) : null,
      beh === 'crawl' ? S2('Crawl speed', 'crawlSpeed', 0.005, 1, { curve: 'log', fmt: x2 }) : null,
      beh === 'crawl' ? S2('Wander', 'jitter', 0, 90, { step: 0.5, fmt: (v) => v.toFixed(0) + '°' }) : null,
      beh === 'crawl' ? S2('Zig-zag', 'zigzag', 0, 1, { fmt: pctf, title: 'Sharp turns, like lightning' }) : null,
      beh === 'crawl' ? S2('Branching', 'branch', 0, 30, { curve: 2, fmt: x2, title: 'Branches per model size crawled' }) : null,
      beh === 'crawl' && P.branch > 0 ? S2('Branch angle', 'branchAngle', 0, 90, { step: 0.5, fmt: (v) => v.toFixed(0) + '°' }) : null,
      beh === 'crawl' && P.branch > 0 ? S2('Branch size', 'branchScale', 0.2, 1, { fmt: pctf }) : null,
      sub('Over its life'),
      S2('Size at start', 'sizeStart', 0.02, 4, { curve: 1.6, fmt: (v) => v.toFixed(2) + '×' }),
      beh !== 'stick' ? S2('Size at end', 'sizeEnd', 0, 4, { curve: 1.6, fmt: (v) => v.toFixed(2) + '×' }) : null,
      S2('Size randomness', 'sizeRand', 0, 1, { fmt: pctf }),
      S2('Opacity at start', 'opStart', 0, 1, { fmt: pctf }),
      beh !== 'stick' && beh !== 'bounce' ? S2('Opacity at end', 'opEnd', 0, 1, { fmt: pctf }) : null,
      beh === 'flow' || beh === 'crawl' ? S2('Stamp spacing', 'spacing', 0.05, 2, { curve: 1.6, fmt: pctf, title: 'Distance between paint stamps along the path' }) : null,
    ].filter(Boolean) as HTMLElement[], { id: 'p-receiver' }),
    section('Forces', [
      seg([{ v: 'world', l: 'World', title: 'X, Y, Z of the scene (Y is up, like in Roblox)' }, { v: 'screen', l: 'Screen', title: 'X right, Y up on the screen, Z towards you: turn the camera to make drips run any way' }], () => P.gravity, (v) => { P.gravity = v; }, 'Gravity axes'),
      S2('Gravity X', 'gx', -1, 1, { fmt: x2 }), S2('Gravity Y', 'gy', -1, 1, { fmt: x2 }), S2('Gravity Z', 'gz', -1, 1, { fmt: x2 }),
      S2('Gravity strength', 'gStrength', 0, 6, { curve: 1.6, fmt: x2 }),
      S2('Wind X', 'windX', -3, 3, { fmt: x2 }), S2('Wind Y', 'windY', -3, 3, { fmt: x2 }), S2('Wind Z', 'windZ', -3, 3, { fmt: x2 }),
      sub('Simulation'),
      S2('Time step', 'dt', 1 / 240, 1 / 20, { step: 0.0005, curve: 'log', fmt: (v) => (v * 1000).toFixed(1) + ' ms', title: 'Smaller is smoother and more exact, larger is faster' }),
      S2('Most particles', 'max', 100, 6000, { step: 50, curve: 'log', fmt: (v) => String(Math.round(v)) }),
    ], { id: 'p-forces' }),
  ];
}
const PP_ICON: Record<string, string> = { leaks: 'ppDrop', leaksHeavy: 'ppDrop', rain: 'ppRain', stream: 'ppStream', splat: 'ppSplat', splatter: 'ppSplat', sparks: 'ppSpark', sand: 'ppGrit', dust: 'ppGrit', puddle: 'ppPool', burn: 'ppBurn', veins: 'ppBranch', electric: 'ppBolt', fracture: 'ppCrack', organic: 'ppBranch' };

// ---------------------------------------------------------------- screen stencil (tiled over the view) and pressure curve
export function screenStencilSection(rerender: () => void): HTMLElement {
  const P = S.brush.screen; const list = images();
  return section('Screen stencil', [
    note('Tile an image over the view and the brush only paints where it is white, like spray paint through a stencil. Turn the camera and paint again for a different angle.', 'dim'),
    toggleRow('Paint through the stencil', () => P.on, (v) => { P.on = v; bus.emit('stencil'); rerender(); }),
    P.on ? h('div.agrid', {}, ...list.slice(0, 120).map((a) => h('button.acell' + (P.id === a.id ? '.on' : ''), { type: 'button', title: a.name, onclick: () => { P.url = a.url; P.id = a.id; P.name = a.name; getTex(a.url); bus.emit('stencil'); rerender(); } }, h('img', { src: a.url, alt: '', loading: 'lazy', onerror: (ev: Event) => (ev.target as HTMLElement).parentElement?.remove() })))) : null,
    P.on ? slider({ label: 'Tiles across the view', min: 0.5, max: 30, step: 0.1, def: S0.brush.screen.scale, get: () => P.scale, set: (v) => { P.scale = v; bus.emit('stencil'); }, fmt: (v) => v.toFixed(1) }) : null,
    P.on ? toggleRow('Invert (paint where it is black)', () => P.invert, (v) => { P.invert = v; bus.emit('stencil'); }) : null,
    P.on ? slider({ label: 'Show on screen', min: 0, max: 1, def: S0.brush.screen.show, get: () => P.show, set: (v) => { P.show = v; bus.emit('stencil'); }, fmt: pct }) : null,
  ].filter(Boolean) as HTMLElement[], { id: 'screenst' });
}
let scrOv: HTMLElement | null = null;
export function mountScreenStencil() {
  scrOv = h('div.scr-ov', { hidden: true }); document.body.appendChild(scrOv);
  const upd = () => {
    const P = S.brush.screen; const paintTool = ['brush', 'eraser', 'path', 'particle', 'clone', 'smudge'].includes(S.tool);
    const on = P.on && !!P.url && paintTool && S.mode !== 'bake' && P.show > 0; scrOv!.hidden = !on; if (!on) return;
    const r = view.rect3D(); const tex = getTex(P.url!); const img: any = tex?.image; const asp = img ? img.width / Math.max(1, img.height) : 1;
    const th = r.height / P.scale;
    Object.assign(scrOv!.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', opacity: String(P.show), backgroundImage: `url("${P.url}")`, backgroundSize: `${th * asp}px ${th}px`, backgroundPosition: '0 100%', filter: P.invert ? 'invert(1)' : '' });
  };
  for (const ev of ['stencil', 'tool', 'mode', 'workspace', 'viewrects', 'display', 'tex-loaded']) bus.on(ev, upd);
  addEventListener('resize', upd); upd();
}
/** The pen pressure curve: drag the two points; the line shows what each pressure does to size and flow. */
export function pressureCurveEditor(): HTMLElement {
  const W = 220, H = 120; const c = h('canvas.pcurve', { width: W * 2, height: H * 2, title: 'Drag the points. Left: light pressure, right: full pressure.' }) as HTMLCanvasElement;
  c.style.width = W + 'px'; c.style.height = H + 'px';
  const pts = () => S.brush.pCurve;
  const toPx = (x: number, y: number) => [8 + x * (W - 16), H - 8 - y * (H - 16)];
  const draw = () => {
    const g = c.getContext('2d')!; g.setTransform(2, 0, 0, 2, 0, 0); g.clearRect(0, 0, W, H);
    g.fillStyle = '#1b1b1b'; g.fillRect(0, 0, W, H); g.strokeStyle = '#2c2c2c'; g.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const [x] = toPx(i / 4, 0); const [, y] = toPx(0, i / 4); g.beginPath(); g.moveTo(x, 8); g.lineTo(x, H - 8); g.moveTo(8, y); g.lineTo(W - 8, y); g.stroke(); }
    const p = pts(); const [x0, y0] = toPx(0, 0), [x1, y1] = toPx(p[0], p[1]), [x2, y2] = toPx(p[2], p[3]), [x3, y3] = toPx(1, 1);
    g.strokeStyle = '#555'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.moveTo(x3, y3); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]);
    g.strokeStyle = '#4b95ee'; g.lineWidth = 2; g.beginPath(); g.moveTo(x0, y0); g.bezierCurveTo(x1, y1, x2, y2, x3, y3); g.stroke();
    g.fillStyle = '#f2f2f2'; for (const [x, y] of [[x1, y1], [x2, y2]]) { g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill(); }
  };
  let drag = -1;
  c.addEventListener('pointerdown', (e) => {
    const r = c.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top; const p = pts();
    const d1 = Math.hypot(mx - toPx(p[0], p[1])[0], my - toPx(p[0], p[1])[1]), d2 = Math.hypot(mx - toPx(p[2], p[3])[0], my - toPx(p[2], p[3])[1]);
    drag = d1 < d2 ? 0 : 2; c.setPointerCapture(e.pointerId);
  });
  c.addEventListener('pointermove', (e) => {
    if (drag < 0) return; const r = c.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left - 8) / (W - 16))), y = Math.min(1, Math.max(0, (H - 8 - (e.clientY - r.top)) / (H - 16)));
    const p = pts().slice(); p[drag] = x; p[drag + 1] = y; S.brush.pCurve = p; draw();
  });
  c.addEventListener('pointerup', () => { drag = -1; });
  draw();
  const presets: [string, number[]][] = [['Linear', [0.25, 0.25, 0.75, 0.75]], ['Soft', [0.2, 0.55, 0.5, 0.95]], ['Firm', [0.5, 0.05, 0.8, 0.45]], ['S-curve', [0.45, 0.05, 0.55, 0.95]]];
  return h('div.pcurve-box', {}, c, h('div.row.wrap', {}, ...presets.map(([n, v]) => btn(n, () => { S.brush.pCurve = v.slice(); draw(); }, 'small ghost'))));
}
