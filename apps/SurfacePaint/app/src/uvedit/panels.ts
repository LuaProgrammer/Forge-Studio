// UV Editing workspace, the interface: the UV tools panel (right), the UV status panel (left), the tool strip
// (Select, Move, Rotate, Scale, Seams) and the tool bar (quick actions and the Apply button with its menu).
// Everything is redrawn from the session state by `render()`.
import { h } from '../util';
import { M } from '../core/model';
import { TS } from '../layers/sets';
import { icon } from '../ui/icons';
import { toast } from '../ui/toast';
import { slider, toggleRow, seg, section, showMenu, tips, keyRows, note } from '../ui/widgets';
import { UVE, type UVTool } from './state';
import { uiHooks, act, closeUVEditor, session, setTool, setView, setBg, RAMPS, type Action } from './ui';
import type { UVBg } from './state';
import { saveMeshAs } from './meshout';

const safe = (run: () => any) => () => { try { const r = run(); if (r?.catch) r.catch((e: any) => toast(String(e?.message || e), 'bad')); } catch (e: any) { toast(String(e?.message || e), 'bad'); } };
const b = (label: string, run: () => any, title = '', cls = '') => h('button.uve-b' + (cls ? '.' + cls : ''), { type: 'button', text: label, title, onclick: safe(run) });
const A = (label: string, a: Action, title: string, cls = '') => b(label, () => act(a), title, cls);
const row = (...kids: any[]) => h('div.uve-row', {}, ...kids);

// ---------------------------------------------------------------- the apply menu (opens upward, like the Bake button's)
function applyMenu(anchor: HTMLElement) {
  const r = anchor.getBoundingClientRect();
  showMenu([
    { label: 'Apply (keep the original UVs to go back to)', run: () => closeUVEditor('apply') },
    { label: 'Apply as the original UVs (update this project’s mesh)', run: () => closeUVEditor('override') },
    { sep: true },
    { label: 'Save as a new mesh: OBJ…', run: () => saveMeshAs('obj') },
    { label: 'Save as a new mesh: glTF (.glb)…', run: () => saveMeshAs('glb') },
    { sep: true },
    { label: 'Cancel: back to the UVs from before this session', run: () => closeUVEditor('cancel') },
  ], r.left, r.top);
  const m = document.querySelector('.menu') as HTMLElement | null;
  if (m) { const up = r.top > innerHeight / 2; m.style.top = (up ? Math.max(4, r.top - m.offsetHeight - 4) : r.bottom + 4) + 'px'; m.style.left = Math.max(4, Math.min(innerWidth - m.offsetWidth - 4, r.right - m.offsetWidth)) + 'px'; }
}
function applyButton() {
  const more = h('button.uve-more', { type: 'button', title: 'More ways to apply or save', html: icon('chevronDown', 12) });
  more.addEventListener('click', () => applyMenu(more));
  return h('div.uve-split', {}, h('button.uve-apply', { type: 'button', text: 'Apply', title: 'Keep these UVs and go back to painting (Enter). The original UVs stay in the project until you make these the original', onclick: safe(() => closeUVEditor('apply')) }), more);
}

// ---------------------------------------------------------------- right: UV tools
export const toolsEl = h('div.uvp');
function renderTools() {
  const sc = toolsEl.scrollTop; toolsEl.innerHTML = '';
  if (!UVE.on || !M.model) { toolsEl.append(h('div.empty', {}, note('Open <b>UV Editing</b> from its tab or the 2D view’s <b>Edit UVs</b> button.', 'dim'))); return; }
  const nSel = UVE.sel.size; const on = nSel ? `the ${nSel} selected` : 'every unlocked island';
  toolsEl.append(
    section('Selection', [
      row(b('All', () => session.select(session.topo?.islands.map(session.keyOf) || [], 'set'), 'Ctrl+A'), b('None', () => session.select([], 'set'), 'Esc'),
        b('Invert', () => session.select((session.topo?.islands || []).map(session.keyOf).filter((k) => !UVE.sel.has(k)), 'set')),
        b('Lock', () => { for (const k of UVE.sel) UVE.locked.add(k); render(); session.select([...UVE.sel], 'set'); }, 'Locked islands stay where they are: actions, fixes and packing leave them alone'),
        b('Unlock', () => { if (UVE.sel.size) for (const k of UVE.sel) UVE.locked.delete(k); else UVE.locked.clear(); session.select([...UVE.sel], 'set'); }, 'Unlock the selected islands (all when nothing is selected)')),
      note(`Actions work on ${on}.`, 'dim'),
    ], { id: 'uv.sel' }),
    section('Fix', [
      row(A('Fix stretch', 'fix', 'Lay the stretched islands (or the selected ones) flat again keeping their size; still stretched, they get a seam from their worst spot and are laid flat again. Overlaps are moved to free space after', 'pri'),
        A('Fix overlaps', 'repack', 'Move islands that lie on others (or outside the square) to free space, at their size'),
        A('Match density', 'match', 'The same texels per model unit for every island (the set’s average)')),
      slider({ label: 'Stretch goal', min: 1.05, max: 2, step: 0.05, def: 1.2, get: () => UVE.goal, set: (v) => { UVE.goal = v; }, fmt: (v) => v.toFixed(2) + '×', title: 'Fix stretch stops when an island is stretched less than this (1 = none)' }),
      slider({ label: 'Most new seams', min: 0, max: 12, step: 1, def: 4, get: () => UVE.maxCuts, set: (v) => { UVE.maxCuts = Math.round(v); }, fmt: (v) => String(Math.round(v)), title: 'Fix stretch: how many seams it may cut per island (0 = only relax)' }),
    ], { id: 'uv.fix' }),
    section('Arrange', [
      row(A('⟲ 90°', 'rotL', 'Turn left a quarter'), A('⟳ 90°', 'rotR', 'Turn right a quarter'), A('Flip U', 'flipU', 'Mirror across'), A('Flip V', 'flipV', 'Mirror up and down')),
      row(A('Straighten', 'straight', 'Turn each island to its smallest box, long side across'),
        A('To rectangle', 'rectify', 'Make each island a straight rectangle, sides by their 3D length: belts, treads, trims and other strips'),
        A('Stack similar', 'stack', 'Put copies of the same part on top of each other (they share texels)')),
    ], { id: 'uv.arr' }),
    section('Unwrap', [
      row(A('Unwrap', 'unwrap', 'Lay the islands flat again, cut only at seams (the whole set when nothing is selected: then packed). Closed parts get a seam automatically', 'pri'),
        A('Unfold', 'unfold', 'Relax the islands inside their cuts and seams: less stretch, same size and place'),
        A('Auto unwrap', 'auto', 'New UVs for the whole set with xatlas, packed with the margin below')),
      toggleRow('Keep sizes (ARAP)', () => UVE.arap, (v) => { UVE.arap = v; }, 'After the angle-keeping flattening, settle the triangles toward their real size: much less stretch'),
      h('div.uve-sub', { text: `Seams · ${UVE.seams.size} edge${UVE.seams.size === 1 ? '' : 's'}` }),
      row(b(UVE.tool === 'seam' ? 'Marking seams (S)' : 'Mark seams (S)', () => setTool(UVE.tool === 'seam' ? 'select' : 'seam'), 'Click or drag over edges in the 3D or 2D view to mark seams (again to clear them)', UVE.tool === 'seam' ? 'on' : ''),
        A('From UV cuts', 'cuts', 'Mark seams wherever the UVs are already cut'), A('Clear', 'clearSeams', 'Remove every seam')),
      row(A('Sharp edges', 'sharp', 'Mark seams where the surface folds sharper than the angle below'), A('Between parts', 'parts', 'Mark seams where the mesh’s parts (objects) meet')),
      slider({ label: 'Sharp angle', min: 10, max: 150, step: 1, def: 60, get: () => UVE.sharpDeg, set: (v) => { UVE.sharpDeg = Math.round(v); }, fmt: (v) => Math.round(v) + '°' }),
    ], { id: 'uv.unwrap' }),
    section('Pack', [
      slider({ label: 'Margin (px)', min: 0, max: 64, step: 1, get: () => UVE.margin, set: (v) => { UVE.margin = Math.round(v); }, fmt: (v) => String(Math.round(v)), title: 'Pixels between islands at this texture set’s size' }),
      slider({ label: 'Padding (px)', min: 0, max: 64, step: 1, get: () => UVE.padding, set: (v) => { UVE.padding = Math.round(v); }, fmt: (v) => String(Math.round(v)), title: 'Pixels from the texture’s edges' }),
      toggleRow('Rotate islands', () => UVE.rotate, (v) => { UVE.rotate = v; }, 'Islands may turn to fit better'),
      toggleRow('Match density first', () => UVE.match, (v) => { UVE.match = v; }, 'Even out texel density before packing'),
      row(A('Pack', 'pack', 'Fit the islands into the square, as large as they go, around locked ones', 'pri')),
    ], { id: 'uv.pack' }),
  );
  toolsEl.scrollTop = sc;
}

// ---------------------------------------------------------------- left: UV status
const CHK = (a: string, b: string) => `conic-gradient(${a} 25%, ${b} 0 50%, ${a} 0 75%, ${b} 0) 0 0 / 8px 8px`;
const BGS: { id: UVBg; title: string; css: string }[] = [
  { id: 'texture', title: 'The painted texture', css: 'linear-gradient(135deg, #6a8fd0, #c98b5a)' },
  { id: 'dark', title: 'Dark checkers', css: CHK('#1c1c1c', '#2b2b2b') },
  { id: 'light', title: 'Light checkers', css: CHK('#ffffff', '#cccccc') },
  { id: 'gray', title: 'Dark gray', css: '#333' },
  { id: 'white', title: 'White', css: '#fff' },
];
export const infoEl = h('div.uvp');
function legendBar(stops: number[][], l: string, r: string) {
  const css = stops.map((s, i) => `rgb(${s.map((v) => Math.round(v * 255)).join(',')}) ${Math.round((i / (stops.length - 1)) * 100)}%`).join(',');
  return h('div.uvc-bar', {}, h('span', { text: l }), h('i', { style: { background: `linear-gradient(90deg, ${css})` } }), h('span', { text: r }));
}
function renderInfo() {
  const sc = infoEl.scrollTop; infoEl.innerHTML = '';
  if (!UVE.on || !M.model) { infoEl.append(h('div.empty', {}, note('Nothing is being edited.', 'dim'))); return; }
  const st = session.status; const n = session.islandCount(); const set = TS.sets[TS.cur]; const C = session.COL;
  const chip = (kind: 'big' | 'small' | 'stretch' | 'overlap', label: string, c: number[], count: number, title: string) =>
    h('button.uve-chip' + (count ? '' : '.none'), { type: 'button', title: title + '\nClick: select them · Shift+click: add them', onclick: (e: MouseEvent) => session.selectProblem(kind, e.shiftKey) },
      h('i', { style: { background: `rgb(${c.map((x) => Math.round(x * 255)).join(',')})` } }), h('span', { text: `${label} ${count}` }));
  const ov = st ? new Set([...st.overlap, ...st.outside]).size : 0;
  // the selection's numbers
  const sel = session.selIslands(); let selLine = '';
  if (sel.length && st && session.topo) {
    const idx = sel.map((I) => session.topo!.islands.indexOf(I)); const a = sel.reduce((x, I) => x + I.areaUV, 0) || 1;
    const sMean = idx.reduce((x, i, j) => x + st.islSt[i] * sel[j].areaUV, 0) / a; const dMean = idx.reduce((x, i, j) => x + st.rel[i] * sel[j].areaUV, 0) / a;
    selLine = `${sel.length} selected · stretch ${sMean.toFixed(2)}× · density ${dMean.toFixed(2)}× of the average`;
  }
  infoEl.append(
    section('Texture set', [
      h('div.uve-l', { html: `<b>${set ? set.name : ''}</b> · ${n} island${n === 1 ? '' : 's'}${UVE.locked.size ? ` · ${UVE.locked.size} locked` : ''}` }),
      selLine ? h('div.uve-l.dim', { text: selLine }) : null,
    ], { id: 'uv.set' }),
    section('Show', [
      seg([{ v: 'status', l: 'Problems', title: 'Islands colored by what is wrong with them' }, { v: 'stretch', l: 'Stretch', title: 'Each triangle by how much it is squashed one way, on the model too' }, { v: 'density', l: 'Density', title: 'Each triangle by texels per model unit against the average, on the model too' }, { v: 'plain', l: 'None', title: 'Only the selection' }], () => UVE.view, (v) => setView(v)),
      UVE.view === 'stretch' ? legendBar(RAMPS.stretch, 'none', '3× and more') : UVE.view === 'density' ? legendBar(RAMPS.density, '¼× (blurrier)', '4× (sharper)') : null,
      h('div.uve-bgrow', {}, h('span.dim', { text: 'Background' }), ...BGS.map((g) => h('button.uve-bg' + (UVE.bg === g.id ? '.on' : ''), { type: 'button', title: g.title, 'aria-pressed': String(UVE.bg === g.id), onclick: () => setBg(g.id) }, h('i', { style: { background: g.css } })))),
      h('div.uve-chips', {},
        chip('big', 'Too big', C.big, st?.big.size || 0, 'More texels per model unit than the average (×1.5 and up): sharper than the rest'),
        chip('small', 'Too small', C.small, st?.small.size || 0, 'Fewer texels per model unit than the average (×0.67 and down): blurrier than the rest'),
        chip('stretch', 'Stretched', C.stretch, st?.stretch.size || 0, 'Squashed one way (1.5× and up): paint smears along it. Fix stretch repairs them'),
        chip('overlap', 'Overlapping', C.overlap, ov, 'On top of another island or outside the 0–1 square: they share texels. Fix overlaps moves them')),
    ], { id: 'uv.show' }),
    section('Original UVs', [
      note(UVE.original ? 'The mesh’s UVs from before the first edit are kept in the project.' : 'These are the mesh’s original UVs.', 'dim'),
      row(b('Revert to original', () => session.revertOriginal(), 'Back to the UVs the mesh had before it was first edited here (paint follows)', UVE.original ? '' : 'dis')),
    ], { id: 'uv.orig', startCollapsed: true }),
    section('Keys', [keyRows([['Q / W / E / R', 'Select · Move · Rotate · Scale'], ['S', 'Mark seams'], ['Shift+click / Ctrl+click', 'add / toggle'], ['Shift+drag', 'straight moves, 15° turns'], ['Ctrl+Z / Ctrl+Shift+Z', 'undo / redo here'], ['Enter', 'apply'], ['Right drag', 'orbit the 3D view']]),
      tips(['Edits here clear the paint history: paint, masks and baked maps follow the UVs.'])], { id: 'uv.keys', startCollapsed: true }),
  );
  infoEl.scrollTop = sc;
}

// ---------------------------------------------------------------- tool strip and tool bar
const TOOLS: { id: UVTool; label: string; key: string; icon: string }[] = [
  { id: 'select', label: 'Select', key: 'Q', icon: 'sClick' }, { id: 'move', label: 'Move', key: 'W', icon: 'gzMove' },
  { id: 'rotate', label: 'Rotate', key: 'E', icon: 'gzRotate' }, { id: 'scale', label: 'Scale', key: 'R', icon: 'gzScale' }, { id: 'seam', label: 'Mark seams', key: 'S', icon: 'cut' },
];
const TOOL_HELP: Record<UVTool, string> = {
  select: 'Click or box-select islands, drag one to move it; the box’s corners scale, its dot turns',
  move: 'Drag anywhere to move the selection (Shift: straight)', rotate: 'Drag around the selection to turn it (Shift: 15° steps)',
  scale: 'Drag away from the selection’s center to grow it, toward it to shrink it', seam: 'Click or drag over edges in the 3D or 2D view: marks seams, again clears them',
};
export const stripEl = h('div.uv-strip');
function renderStrip() {
  stripEl.innerHTML = '';
  for (const t of TOOLS) stripEl.append(h('button.tool', { type: 'button', title: `${t.label} (${t.key})`, 'aria-label': t.label, 'aria-pressed': String(UVE.tool === t.id), html: icon(t.icon, 18), onclick: () => setTool(t.id) }));
  stripEl.append(h('div.sep'),
    h('button.tool', { type: 'button', title: 'Undo (Ctrl+Z)', html: icon('undo', 18), disabled: !UVE.undo.length, onclick: safe(() => session.undo()) }),
    h('button.tool', { type: 'button', title: 'Redo (Ctrl+Shift+Z)', html: icon('redo', 18), disabled: !UVE.redo.length, onclick: safe(() => session.redo()) }));
}
export const barEl = h('div.uve-bar');
function renderBar() {
  barEl.innerHTML = ''; if (!UVE.on) return;
  const t = TOOLS.find((x) => x.id === UVE.tool)!;
  barEl.append(h('span.tp-tool', { html: icon('uv', 15) + '<span>UV Editing</span>' }), h('span.dim.uve-tool', { text: `${t.label}: ${TOOL_HELP[t.id]}` }), h('div.grow'),
    A('Fix stretch', 'fix', 'Repair the stretched islands (see Fix in UV tools)'), A('Unwrap', 'unwrap', 'Lay flat again, cut at seams'), A('Pack', 'pack', 'Fit the islands into the square'),
    h('span.sep'), applyButton());
}

export function render() { renderTools(); renderInfo(); renderStrip(); renderBar(); }
uiHooks.render = render;
