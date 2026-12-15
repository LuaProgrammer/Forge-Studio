// Extensions › 3D › Import 3D Model… : open an OBJ, FBX, glTF or GLB model, turn it, light it, then put it on the
// page with one click — as a picture (with its soft shadow), or as vector shapes (shaded polygons, a hidden-line
// drawing, an X-ray wireframe, a silhouette, or a trace of the render). The window is the app's own: its number boxes
// and sliders are the shared components (scrub, wheel, math), and it docks like any panel.
//  • Drag the view: turn the model (Shift: roll). Alt+drag: move the light. Wheel: zoom. Double-click: reset the turn.
//  • Drop model files on the view (with their textures or .mtl alongside) or use Open model….
import { centerNewPivots } from '@forge/drawing/commands';
import type { Editor } from '../../core/editor';
import { createNode, uid } from '@forge/drawing/model/factory';
import type { PathData, SubPath } from '@forge/drawing/model/types';
import { invert } from '@forge/drawing/math/matrix';
import { traceImage, TRACE_DEFAULTS } from '../../core/trace';
import { pickFile } from '../../io/download';
import { modal } from '../dialogs';
import { buildForm, type ExtField, type FormController } from '../extui';
import { h, svgIcon, toast } from '../dom';
import { ICONS } from '../icons';
import { MODEL_EXT, parseModel, sampleModel, Scene3D, VIEW_DEFAULT, type View3D } from './scene3d';
import { vectorize, type VectorStyle } from './vectorize3d';
import { viewSelector } from './viewselector';
import { askConfirm } from '../userext';
import { contextMenu } from '../ctxmenu';
import * as THREE from 'three';

const PREF_KEY = 'vf.model3d';
type V = Record<string, unknown>;

interface OutSettings { out: 'shaded' | 'shaded-edges' | 'hidden-line' | 'xray' | 'silhouette' | 'trace'; size: number; quality: number; steps: number; mergeAngle: number; edgeColor: string; edgeWidth: number; paperColor: string; traceColors: number; groundInPicture: boolean }
const OUT_DEFAULT: OutSettings = { out: 'shaded', size: 512, quality: 2048, steps: 0, mergeAngle: 1, edgeColor: '#1a1a1a', edgeWidth: 1, paperColor: '#ffffff', traceColors: 8, groundInPicture: true };

const isModel = (f: File) => MODEL_EXT.includes(f.name.split('.').pop()!.toLowerCase());

/**
 * The 3D view outlives its window: closing the dialog keeps the model (and the WebGL view holding it) for the rest of
 * the session, so reopening Import 3D Model shows it again. Only restarting the app lets it go.
 */
let kept: { canvas: HTMLCanvasElement; scene: Scene3D; name: string } | null = null;

export function import3dDialog(ed: Editor, files?: File[]) {
  let saved: V = {};
  try { saved = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}') as V; } catch { /* first time */ }
  const values: V = { ...VIEW_DEFAULT, ...OUT_DEFAULT, ...saved };
  const canvas = kept?.canvas ?? h('canvas', { class: 'm3-canvas' }) as HTMLCanvasElement;
  let scene: Scene3D;
  try { scene = kept?.scene ?? new Scene3D(canvas); }
  catch (e) { toast(`3D needs WebGL, which isn't available here: ${(e as Error).message}`, 'error'); return; }
  const session = kept ?? { canvas, scene, name: 'Model' };
  kept = session;
  const view = (): View3D => { const o = {} as Record<string, unknown>; for (const k of Object.keys(VIEW_DEFAULT)) o[k] = values[k]; return o as unknown as View3D; };
  const out = (): OutSettings => { const o = {} as Record<string, unknown>; for (const k of Object.keys(OUT_DEFAULT)) o[k] = values[k]; return o as unknown as OutSettings; };
  scene.set(view());
  let frame = 0;
  const draw = () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; scene.render(); axes?.draw(); }); };
  let axes: ReturnType<typeof viewSelector> | null = null;
  const save = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(values)); } catch { /* private mode */ } };
  const info = h('div', { class: 'm3-info' });
  const empty = h('div', { class: 'm3-empty' }, svgIcon(ICONS.model3d, 40), h('b', {}, 'Drop a 3D model here'), h('span', {}, 'OBJ, FBX, glTF or GLB — with its textures or .mtl alongside'));
  let modelName = 'Model';
  const showModel = (name: string) => { modelName = name; session.name = name; empty.hidden = true; info.textContent = `${name} · ${scene.triangles().toLocaleString()} triangles`; draw(); };

  const load = async (list: File[]) => {
    const main = list.find(isModel);
    if (!main) { toast('No model file (OBJ, FBX, glTF, GLB) among those', 'error'); return; }
    info.textContent = `Loading ${main.name}…`;
    try {
      const root = await parseModel(main.name, await main.arrayBuffer(), list.filter((f) => f !== main));
      scene.setModel(root);
      showModel(main.name.replace(/\.[^.]+$/, ''));
    } catch (e) { info.textContent = ''; toast(`Could not open ${main.name}: ${(e as Error).message}`, 'error'); }
  };

  // ── the forms: a strip of the turn and camera on top (like the screenshot's context bar), the rest at the side ──
  let top: { el: HTMLElement; ui: FormController }, side: { el: HTMLElement; ui: FormController };
  const changed = (key: string, final: boolean) => {
    if (key in VIEW_DEFAULT) { scene.set(view()); draw(); }
    top?.ui.refresh(); side?.ui.refresh();
    if (final) save();
  };
  const deg = (key: string, label: string, min: number, max: number, title: string): ExtField => ({ type: 'number', key, label, min, max, step: 1, suffix: '°', decimals: 1, title, width: 86 });
  top = buildForm(ed, [{ type: 'row', fields: [
    deg('yaw', 'Yaw', -360, 360, 'Turn around the vertical (drag the view sideways)'),
    deg('pitch', 'Pitch', -90, 90, 'Tilt towards you (drag the view up and down)'),
    deg('roll', 'Roll', -180, 180, 'Roll around the view axis (Shift+drag)'),
    { type: 'number', key: 'fov', label: 'FOV', min: 5, max: 120, step: 1, suffix: '°', width: 78, title: 'Field of view: small = flat telephoto, large = wide angle', enabled: (v) => v.projection !== 'orthographic' },
    { type: 'number', key: 'scale', integer: true, label: 'Scale', min: 5, max: 400, step: 1, suffix: '%', width: 82, title: 'How big the model is in the view (wheel)' },
    { type: 'segmented', key: 'projection', options: [['perspective', 'Perspective'], ['orthographic', 'Orthographic']] },
  ] }], values, changed, () => close());
  side = buildForm(ed, [{ type: 'tabs', tabs: [
    { label: 'Light', fields: [
      { type: 'slider', key: 'lightYaw', label: 'Light around', min: -180, max: 180, step: 1, suffix: '°', title: 'Alt+drag the view to move the light' },
      { type: 'slider', key: 'lightPitch', label: 'Light height', min: -10, max: 90, step: 1, suffix: '°' },
      { type: 'slider', key: 'light', label: 'Sun', min: 0, max: 8, step: 0.1 },
      { type: 'slider', key: 'ambient', label: 'Fill', min: 0, max: 4, step: 0.05, title: 'Soft light from all around (sky above, darker below)' },
      { type: 'color', key: 'lightColor', label: 'Sun color' },
      { type: 'separator' },
      { type: 'toggle', key: 'shadows', label: 'Shadows' },
      { type: 'check', key: 'ground', label: 'Shadow on the ground', enabled: (v) => !!v.shadows },
      { type: 'slider', key: 'shadowSoftness', label: 'Softness', min: 1, max: 16, step: 0.5, enabled: (v) => !!v.shadows },
      { type: 'slider', key: 'shadowOpacity', label: 'Ground shadow', min: 0, max: 1, step: 0.01, enabled: (v) => !!v.shadows && !!v.ground },
    ] },
    { label: 'Look', fields: [
      { type: 'select', key: 'material', label: 'Material', options: [['original', 'The model’s own'], ['clay', 'Clay (one color)'], ['toon', 'Toon (flat steps)']] },
      { type: 'color', key: 'color', label: 'Clay color', visible: (v) => v.material === 'clay' },
      { type: 'number', key: 'toonSteps', integer: true, label: 'Tones', min: 2, max: 8, step: 1, visible: (v) => v.material === 'toon' },
      { type: 'check', key: 'flat', label: 'Flat shading (show the facets)', visible: (v) => v.material !== 'toon' },
      { type: 'button', label: 'Reset view and light', icon: 'undo', onClick: (_v, f) => { for (const [k, x] of Object.entries(VIEW_DEFAULT)) f.set(k, x); scene.set(view()); draw(); save(); } },
    ] },
    { label: 'Output', fields: [
      { type: 'select', key: 'out', label: 'To vector as', options: [
        ['shaded', 'Shaded polygons'], ['shaded-edges', 'Shaded polygons with edges'], ['hidden-line', 'Hidden-line drawing'],
        ['xray', 'X-ray wireframe (every edge)'], ['silhouette', 'Silhouette'], ['trace', 'Trace the render (keeps shadows)'],
      ] },
      { type: 'number', key: 'steps', integer: true, label: 'Shade tones', min: 0, max: 12, step: 1, title: '0: every face its own shade; 2–12: flat tones, like a poster', visible: (v) => ['shaded', 'shaded-edges'].includes(String(v.out)) },
      { type: 'number', key: 'mergeAngle', label: 'Merge faces within', min: 0, max: 60, step: 0.5, suffix: '°', title: 'Neighbouring faces this close in angle (and of the same shade) become one shape', visible: (v) => !['xray', 'silhouette', 'trace'].includes(String(v.out)) },
      { type: 'row', fields: [
        { type: 'color', key: 'edgeColor', label: 'Ink color', title: 'Edges and lines (the silhouette’s fill)', visible: (v) => ['shaded-edges', 'hidden-line', 'xray', 'silhouette'].includes(String(v.out)) },
        { type: 'number', key: 'edgeWidth', label: 'Width', min: 0.1, max: 20, step: 0.25, suffix: 'px', visible: (v) => ['shaded-edges', 'hidden-line', 'xray'].includes(String(v.out)) },
      ] },
      { type: 'color', key: 'paperColor', label: 'Face fill', visible: (v) => v.out === 'hidden-line' },
      { type: 'number', key: 'traceColors', integer: true, label: 'Colors', min: 2, max: 32, step: 1, visible: (v) => v.out === 'trace' },
      { type: 'separator' },
      { type: 'number', key: 'size', label: 'Size on the page', min: 16, max: 20000, step: 8, suffix: 'px', title: 'The longer side of what is placed' },
      { type: 'select', key: 'quality', label: 'Picture quality', options: [['1024', 'Low (1024 px)'], ['2048', 'Medium (2048 px)'], ['4096', 'High (4096 px)']] },
      { type: 'check', key: 'groundInPicture', label: 'Ground shadow in the picture' },
    ] },
  ] }], values, changed, () => close());

  // ── the view: drag to turn, Alt+drag the light, wheel to zoom ──
  const wrap = h('div', { class: 'm3-view' }, canvas, empty, info);
  // The model's handles (move / turn / scale), switched on from the little bar in the view.
  let gizmo: 'off' | 'rotate' | 'translate' | 'scale' = (saved.gizmo as typeof gizmo) ?? 'off';
  const vbtn = (icon: keyof typeof ICONS, title: string, on: () => boolean, run: () => void) => {
    const b = h('button', { class: 'icon-btn m3-vb', title }, svgIcon(ICONS[icon], 15));
    b.onclick = (e) => { e.stopPropagation(); run(); syncBar(); };
    return { b, on };
  };
  const setGizmo = (m: typeof gizmo) => {
    gizmo = m; values.gizmo = m; save();
    scene.setGizmo(m, (v, final) => { Object.assign(values, v); scene.set(view()); top.ui.refresh(); side.ui.refresh(); draw(); if (final) save(); }, draw);
    draw();
  };
  scene.gizmoDone = () => save();
  const vbs = [
    vbtn('gizmo3d', 'Handles on the model (move, turn, scale)', () => gizmo !== 'off', () => setGizmo(gizmo === 'off' ? 'rotate' : 'off')),
    vbtn('rotateT', 'Turn with the handles (the rings)', () => gizmo === 'rotate', () => setGizmo('rotate')),
    vbtn('move4', 'Move with the handles (the arrows)', () => gizmo === 'translate', () => setGizmo('translate')),
    vbtn('scaleT', 'Scale with the handles', () => gizmo === 'scale', () => setGizmo('scale')),
    vbtn('home', 'Put the model back in the middle', () => false, () => { values.px = values.py = values.pz = 0; changed('px', true); }),
  ];
  const vbar = h('div', { class: 'm3-vbar' }, ...vbs.map((x) => x.b));
  const syncBar = () => vbs.forEach((x, i) => { x.b.classList.toggle('active', x.on()); if (i > 0 && i < 4) x.b.hidden = gizmo === 'off'; });
  syncBar();
  wrap.append(vbar);
  axes = viewSelector({
    quat: () => scene.turntable.quaternion.clone(),
    current: () => ({ yaw: Number(values.yaw), pitch: Number(values.pitch), roll: Number(values.roll) }),
    turnTo: (v, final) => { Object.assign(values, v); changed('yaw', final); },
    orbit: (dx, dy, final) => { if (dx || dy) { values.yaw = Math.round((((Number(values.yaw) + dx * 0.6 + 180) % 360 + 360) % 360 - 180) * 10) / 10; values.pitch = Math.round(Math.max(-90, Math.min(90, Number(values.pitch) + dy * 0.6)) * 10) / 10; } changed('yaw', final); },
    reset: () => { values.yaw = VIEW_DEFAULT.yaw; values.pitch = VIEW_DEFAULT.pitch; values.roll = 0; changed('yaw', true); },
  });
  wrap.append(axes.el);
  void THREE;
  if (gizmo !== 'off') setGizmo(gizmo);
  wrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || scene.gizmoBusy() || (e.target as HTMLElement).closest('.m3-vbar, .m3-axes')) return;
    wrap.setPointerCapture(e.pointerId);
    let x = e.clientX, y = e.clientY;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x, dy = ev.clientY - y; x = ev.clientX; y = ev.clientY;
      const wrapA = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
      if (ev.altKey) { values.lightYaw = wrapA(Number(values.lightYaw) + dx * 0.5); values.lightPitch = Math.max(-10, Math.min(90, Number(values.lightPitch) - dy * 0.4)); }
      else if (ev.shiftKey) values.roll = Math.round(wrapA(Number(values.roll) + dx * 0.4) * 10) / 10;
      else { values.yaw = Math.round(wrapA(Number(values.yaw) + dx * 0.4) * 10) / 10; values.pitch = Math.round(Math.max(-90, Math.min(90, Number(values.pitch) + dy * 0.4)) * 10) / 10; }
      changed('yaw', false);
    };
    const up = () => { wrap.removeEventListener('pointermove', move); wrap.removeEventListener('pointerup', up); save(); };
    wrap.addEventListener('pointermove', move); wrap.addEventListener('pointerup', up);
  });
  wrap.addEventListener('wheel', (e) => { e.preventDefault(); values.scale = Math.round(Math.max(5, Math.min(400, Number(values.scale) * Math.exp(-e.deltaY * 0.0012)))); changed('scale', true); }, { passive: false });
  wrap.addEventListener('dblclick', () => { values.yaw = VIEW_DEFAULT.yaw; values.pitch = VIEW_DEFAULT.pitch; values.roll = 0; changed('yaw', true); });
  wrap.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); wrap.classList.add('drop'); } });
  wrap.addEventListener('dragleave', () => wrap.classList.remove('drop'));
  wrap.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); wrap.classList.remove('drop'); void load(Array.from(e.dataTransfer?.files ?? [])); });
  const ro = new ResizeObserver(() => { const r = wrap.getBoundingClientRect(); if (r.width > 0 && r.height > 0) { scene.resize(r.width, r.height); draw(); } });
  ro.observe(wrap);

  // ── placing it on the page ──
  const aspect = () => scene.width / scene.height;
  /** The page box for something `w` × `h` (any units), its longer side `size` px, centered in the view. */
  const pageBox = (w: number, hh: number) => {
    const size = Math.max(1, Number(values.size) || 512), k = size / Math.max(w, hh);
    const vp = ed.viewport, c = vp.toWorld({ x: vp.width / 2, y: vp.height / 2 });
    return { k, x: c.x - (w * k) / 2, y: c.y - (hh * k) / 2 };
  };
  const placePicture = () => {
    if (!scene.hasModel) { toast('Open a model first'); return; }
    const Q = Number(values.quality) || 2048, a = aspect();
    const w = a >= 1 ? Q : Math.round(Q * a), hh = a >= 1 ? Math.round(Q / a) : Q;
    const snap = scene.snapshot(w, hh, { ground: !!values.groundInPicture });
    const box = alphaBox(snap.px, w, hh);
    if (!box) { toast('Nothing visible to place'); return; }
    const c = document.createElement('canvas'); c.width = box.w; c.height = box.h;
    const full = new ImageData(snap.px, w, hh), tmp = document.createElement('canvas'); tmp.width = w; tmp.height = hh;
    tmp.getContext('2d')!.putImageData(full, 0, 0);
    c.getContext('2d')!.drawImage(tmp, -box.x, -box.y);
    const s = ed.store, asset = uid('a');
    s.doc.assets[asset] = c.toDataURL('image/png');
    // Size on the page follows the view: the whole view's longer side is `size`.
    const pb = pageBox(w, hh);
    const node = createNode({ type: 'image', name: `${modelName} (3D render)`, w: box.w * pb.k, h: box.h * pb.k, asset });
    const parent = s.insertionParent(), q = invert(parent ? s.worldMatrix(parent) : [1, 0, 0, 1, 0, 0]);
    const x = pb.x + box.x * pb.k, y = pb.y + box.y * pb.k;
    node.transform = { ...node.transform, x: q[0] * x + q[2] * y + q[4], y: q[1] * x + q[3] * y + q[5], pivotX: node.w / 2, pivotY: node.h / 2 };
    s.insert(node, parent);
    s.setSelection([node.id]);
    centerNewPivots(s, s.newSinceCommit()); s.emit('structure'); s.commit('Place 3D render');
    ed.requestRender();
    toast(`Placed ${modelName} as a ${box.w} × ${box.h} picture`);
  };
  const placeVector = () => {
    if (!scene.hasModel) { toast('Open a model first'); return; }
    const o = out(), a = aspect(), W = a >= 1 ? 1000 : 1000 * a, H = a >= 1 ? 1000 / a : 1000;
    const pb = pageBox(W, H);
    const s = ed.store, parent = s.insertionParent(), q = invert(parent ? s.worldMatrix(parent) : [1, 0, 0, 1, 0, 0]);
    const toLocal = (px: number, py: number) => { const x = pb.x + px * pb.k, y = pb.y + py * pb.k; return { x: q[0] * x + q[2] * y + q[4], y: q[1] * x + q[3] * y + q[5] }; };
    const ring = (pts: [number, number][], closed = true): SubPath => ({ closed, nodes: pts.map(([px, py]) => { const p = toLocal(px, py); return { x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y }; }) });
    const g = createNode({ type: 'group', name: `${modelName} (3D ${o.out})` });
    s.insert(g, parent);
    let n = 0;
    try {
      if (o.out === 'silhouette' || o.out === 'trace') {
        // From a render: the silhouette is its coverage in one color; a trace keeps the shading and the shadow.
        const R = 900, w = Math.round(a >= 1 ? R : R * a), hh = Math.round(a >= 1 ? R / a : R);
        const snap = scene.snapshot(w, hh, { ground: o.out === 'trace' && !!values.ground });
        const px = snap.px;
        for (let i = 0; i < px.length; i += 4) {
          const al = px[i + 3];
          if (o.out === 'silhouette') { const on = al > 127; px[i] = px[i + 1] = px[i + 2] = 0; px[i + 3] = on ? 255 : 0; continue; }
          // Faint parts (the ground shadow) count too: over white, fully covered.
          if (al > 20) { const f = al / 255; for (let k = 0; k < 3; k++) px[i + k] = Math.round(px[i + k] * f + 255 * (1 - f)); px[i + 3] = 255; } else px[i + 3] = 0;
        }
        const layers = traceImage(px, w, hh, { ...TRACE_DEFAULTS, mode: o.out === 'silhouette' ? 'brightness' : 'colors', scans: o.out === 'silhouette' ? 1 : Math.max(2, o.traceColors), removeBackground: false, threshold: 0.5, smooth: 0.6, optimize: 0.5, speckles: 4 });
        const kx = W / w, ky = H / hh;
        for (const l of layers) {
          // A faint, thin area (a soft shadow's edge) can come back with a runaway curve handle: keep handles within
          // the picture (a handle that leaves it is dropped, which makes that side of the curve straight).
          const inside = (x: number, y: number) => Number.isFinite(x) && Number.isFinite(y) && x > -w * 0.25 && x < w * 1.25 && y > -hh * 0.25 && y < hh * 1.25;
          const d: PathData = l.d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((an) => {
            const ix = inside(an.ix, an.iy) ? an : { ix: an.x, iy: an.y }, ox = inside(an.ox, an.oy) ? an : { ox: an.x, oy: an.y };
            const p = toLocal(an.x * kx, an.y * ky), i = toLocal(ix.ix * kx, ix.iy * ky), oo = toLocal(ox.ox * kx, ox.oy * ky);
            return { x: p.x, y: p.y, ix: i.x, iy: i.y, ox: oo.x, oy: oo.y };
          }) }));
          const p = createNode({ type: 'path', name: o.out === 'silhouette' ? 'Silhouette' : l.color, d });
          p.style = { ...p.style, fill: { type: 'solid', color: o.out === 'silhouette' ? o.edgeColor : l.color, alpha: 1 }, stroke: { type: 'none' }, fillRule: 'evenodd' };
          s.insert(p, g.id); n++;
        }
      } else {
        const shapes = vectorize(scene, W, H, { style: o.out as VectorStyle, steps: o.steps, mergeAngle: o.mergeAngle, edgeColor: o.edgeColor, edgeWidth: o.edgeWidth, paperColor: o.paperColor });
        // Faces of one color in a row share a path (fewer objects, same look); edges are drawn per face.
        for (const sh of shapes) {
          const p = createNode({ type: 'path', name: sh.open ? 'Edges' : sh.fill ?? 'Face', d: sh.rings.map((r) => ring(r, !sh.open)) });
          p.style = { ...p.style, fill: sh.fill ? { type: 'solid', color: sh.fill, alpha: 1 } : { type: 'none' }, stroke: sh.stroke ? { type: 'solid', color: sh.stroke, alpha: 1 } : { type: 'none' }, strokeWidth: sh.strokeWidth, lineJoin: 'round', lineCap: 'round', fillRule: 'evenodd' };
          s.insert(p, g.id); n++;
        }
      }
    } catch (e) {
      s.revert(); ed.requestRender();
      const msg = (e as Error).message;
      if (/triangles|faces|edges/.test(msg)) {
        // Too many shapes for the face-by-face kinds: offer the trace, which works at any size.
        void askConfirm(`${msg}\n\nTrace the render instead? It outlines the picture in flat colors (shading and the ground shadow kept), whatever the size of the model. You can also pick it under Output › To vector as, or from the ▾ beside Place as vector.`, { title: 'Big model', okLabel: 'Trace the render' }).then((yes) => {
          if (!yes) return;
          values.out = 'trace'; side.ui.refresh(); save(); placeVector();
        });
      } else toast(msg, 'error');
      return;
    }
    if (!n) { s.revert(); toast('Nothing visible to place'); return; }
    s.setSelection([g.id]);
    centerNewPivots(s, s.newSinceCommit()); s.emit('structure'); s.emit('change'); s.commit('Place 3D as vector');
    ed.requestRender();
    toast(`Placed ${modelName} as ${n.toLocaleString()} vector shape${n === 1 ? '' : 's'}`);
  };

  // The ▾ beside Place as vector: pick how it becomes vectors, then place it.
  const OUT_NAMES: [OutSettings['out'], string][] = [['shaded', 'Shaded polygons'], ['shaded-edges', 'Shaded polygons with edges'], ['hidden-line', 'Hidden-line drawing'], ['xray', 'X-ray wireframe'], ['silhouette', 'Silhouette'], ['trace', 'Trace the render (any size, keeps shadows)']];
  const outMenu = h('button', { class: 'btn primary m3-more', title: 'Place as vector: how (the same as Output › To vector as)' }, svgIcon(ICONS.chevronDown, 11));
  outMenu.onclick = () => {
    const r = outMenu.getBoundingClientRect();
    contextMenu(r.left, r.top - 4, OUT_NAMES.map(([v, label]) => ({ label, check: values.out === v, run: () => { values.out = v; side.ui.refresh(); save(); placeVector(); } })));
  };
  const btn = (label: string, fn: () => void, cls = '', icon?: keyof typeof ICONS, title?: string) => h('button', { class: `btn ${cls}`, onclick: fn, title: title ?? '' }, icon ? svgIcon(ICONS[icon], 12) : null, label);
  const body = h('div', { class: 'm3' },
    h('div', { class: 'm3-top' }, top.el),
    h('div', { class: 'm3-main' }, wrap, h('div', { class: 'm3-side' }, side.el)),
    h('div', { class: 'm3-status hint' }, h('b', {}, 'Drag'), ' to turn the model · ', h('b', {}, 'Shift+drag'), ' to roll · ', h('b', {}, 'Alt+drag'), ' to move the light · ', h('b', {}, 'Wheel'), ' to zoom · ', h('b', {}, 'Double-click'), ' to reset'),
    h('div', { class: 'row xf-buttons' },
      btn('Open model…', async () => { const f = await pickFile('.obj,.fbx,.glb,.gltf,.mtl,.png,.jpg,.jpeg,.bin', true); if (f.length) await load(f); }, '', 'folderOpen'),
      btn('Sample', () => { scene.setModel(sampleModel()); showModel('Sample gem'); }, '', 'model3d', 'A small model to try the settings on'),
      h('span', { class: 'spacer' }),
      btn('Close', () => close()),
      btn('Place as picture', placePicture, '', 'image', 'Render it (with shadows) and place it as a picture'),
      h('span', { class: 'm3-split' }, btn('Place as vector', placeVector, 'primary', 'path', 'Turn it into vector shapes (see Output)'), outMenu)));
  const close = modal('Import 3D Model', body, { wide: true, resizable: true, icon: 'model3d', onClose: () => { ro.disconnect(); if (frame) cancelAnimationFrame(frame); } });
  if (files?.length) void load(files);
  else if (scene.hasModel) showModel(session.name);
}

/** The box of pixels that aren't fully transparent. */
function alphaBox(px: Uint8ClampedArray, w: number, h: number) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 2) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
