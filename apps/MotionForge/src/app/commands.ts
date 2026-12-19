import { exportSvg, exportVforge } from '../io/drawing-files';
import { animatedProps, keyRef, keyTouched, selKeysList, setValue } from '../anim/keyframes';
import { breakApart, canBreak, canCombine, combinePaths } from '../core/combine';
import { setBlur } from '../ui/properties/section-motion-blur';
import { Tools } from '../tools/canvas-tools';
import { Builder } from '../tools/shape-builder';
import { BOX_SHAPES } from '@forge/motion/core/geometry/live-shapes';
import { shapeIcon } from '../ui/icons';
import { doCopy, doCut, doDelete, doPaste, dupRepeat, toggleTransparent } from './edit-actions';
import { Docs } from '../core/documents';
import { EASES } from '@forge/motion/core/easing';
import { effLocked, isGroup } from '@forge/motion/core/groups'; import { groupLayers, moveAmongSiblings, moveLayersTo, ungroupLayer } from '../core/group-edit';
import { Hist, commit } from '../core/history';
import { addLayer, centerAnchor, removeLayer, selectLayer, selectMany, selectableLayers, setTool, soloLayer } from '../core/layer-ops';
import { evalLayer, sortKeys } from '@forge/motion/core/model/interp';
import { P, newLayer, setStatic } from '@forge/motion/core/model/project';
import { SHAPE_KINDS } from '@forge/motion/core/model/schema';
import { RES_PRESETS } from '../core/presets';
import { MODK, deep, h, uid } from '@forge/motion/core/util';
import { BRAND } from '../brand';
import { loadDemo } from '../demos/demos';
import { pasteFromMenu } from './paste';
import { followPath, pathCandidates, stopFollowing } from '../anim/follow-path';
import { MASK_PICKS, maskLayerFor, selectionOrder, maskSelection, releaseMasks, selectionHasMask } from '../core/mask';
import { Exporter } from '../io/exporter';
import { saveCopy, saveProject, saveProjectAs } from '../io/save';
import { openFileDialog } from './open';
import { KINDS } from '../io/files';
import { importFiles } from './import-files';
import { aboutDialog } from './about';
import { layerBounds, layerWorld, shapeToPath } from '@forge/motion/render/geometry';
import { setMode } from '../sheet/mode';
import { openExportPanel } from '../io/export-panel';
import { Sheet } from '../sheet/sheet';
import { EPS, S, layerById, selLayer, selLayers, topSelLayers } from '../state/app-state';
import { Prefs, savePrefs } from '../state/prefs';
import { enterNodeEdit } from '../tools/node-editor';
import { textToShapesDialog } from '../tools/text-shapes';
import { pickColor } from '../ui/components/color-popup';
import { toast } from '../ui/components/toast';
import { updates } from './updates';
import { compSettingsDialog } from '../ui/dialogs/composition';
import { newDialog } from '../ui/home/new-dialog';
import { compGrid, patchGrid } from '../view/grid';
import { Props } from '../ui/properties/panel';
import { openStatusPop } from '../ui/dialogs/grid';
import { keysDialog, prefsDialog } from '../ui/prefs/dialog';
import { EaseUI } from '../ui/easing/ease-panel';
import { pickBackground, setCompSize, toggleRec } from '../ui/comp-actions';
import { Retime, retimeKeys, setLife } from '../anim/timing';
import { applyPtPreset } from '../ui/properties/section-particles';
import { allThemes, cycleTheme, setTheme } from '../ui/theme';
import { LibraryPanel } from '../ui/library/panel';
import { videoDialog } from '../io/video-panel';
import { Graph } from '../ui/timeline/graph';
import { addMarker, jumpMarker, markers, markersToClips } from '../ui/timeline/markers';
import { Timeline } from '../ui/timeline/timeline';
import { UI } from '../ui/ui';
import { onionO, snapO } from '../view/aids-settings';
import { View } from '../view/viewport';
import { quickSearch } from '../ui/quicksearch';


/* ================= commands ================= */
export const newShapeCmd = kind => ({ label: SHAPE_KINDS[kind], icon: shapeIcon(kind), run: () => { const m = Math.min(P.w, P.h) * 0.6; View.createShape({ x: P.w / 2 - m / 2, y: P.h / 2 - m / 2, w: m, h: m }, null, kind); } });
export const needSel = () => !!selLayer();
export const CMDS = {
  'file.new': { label: 'New…', key: MODK + '+N', run: () => newDialog() },
  'file.open': { label: 'Open…', key: MODK + '+O', run: () => openFileDialog() },
  'file.home': { label: 'Home', icon: 'home', run: () => Docs.showHome() },
  'file.save': { label: 'Save', key: MODK + '+S', run: () => saveProject() },
  'file.saveAs': { label: 'Save As…', run: () => saveProjectAs() },
  'file.saveCopy': { label: 'Save a Copy…', run: () => saveCopy() },
  'file.close': { label: 'Close tab', run: () => Docs.close(Docs.active) },
  'file.import3d': { label: 'Import 3D model…', icon: 'model3d', run: () => importFiles('Import a 3D model (pick its textures too)', KINDS.models) },
  'file.import': { label: 'Import image, SVG or VectorForge drawing…', key: MODK + '+I', run: () => importFiles('Import an image, SVG or VectorForge drawing', KINDS.importable) },
  'file.seq': { label: 'Export sprite sheet…', key: MODK + '+E', run: () => { if (S.mode !== 'sheet') setMode('sheet'); openExportPanel(); } },
  'file.vforge': { label: 'Export current frame for VectorForge (.vforge)…', run: () => void exportVforge() },
  'file.svg': { label: 'Export current frame (SVG)…', run: () => void exportSvg() },
  'file.frame': { label: 'Export current frame (PNG)', run: () => Exporter.frame() },
  'file.sheet': { label: 'Build sprite sheet…', key: MODK + '+Alt+S', run: () => setMode('sheet') },
  'file.demos': { label: 'Demos', sub: [{ label: 'Star fill (liquid + mask)', run: () => loadDemo('star') }, { label: 'Sci-fi dial (parenting + pop)', run: () => loadDemo('dial') }, { label: 'Spinner (trim paths)', run: () => loadDemo('spinner') }, { label: 'Loading bar (masks + stripes)', run: () => loadDemo('bar') }, { label: 'Typewriter text', run: () => loadDemo('type') }] },
  'window.nextDoc': { label: 'Next document', run: () => Docs.next(1), enabled: () => Docs.list.length > 1 },
  'window.prevDoc': { label: 'Previous document', run: () => Docs.next(-1), enabled: () => Docs.list.length > 1 },
  'edit.undo': { label: 'Undo', key: MODK + '+Z', run: () => { if (!Builder.undo()) Hist.undo(); }, enabled: () => Hist.idx > 0 || !!Builder.st },
  'edit.redo': { label: 'Redo', key: MODK + '+Shift+Z', run: () => { if (!Builder.redo()) Hist.redo(); }, enabled: () => Hist.idx < Hist.stack.length - 1 || !!Builder.st },
  'edit.cut': { label: 'Cut', key: MODK + '+X', run: () => doCut() },
  'edit.copy': { label: 'Copy', key: MODK + '+C', run: () => doCopy() },
  'edit.paste': { label: 'Paste', key: MODK + '+V', run: () => void pasteFromMenu() },
  'edit.delete': { label: 'Delete', key: 'Del', run: () => doDelete() },
  'edit.allkeys': { label: 'Select all keyframes', key: MODK + '+Alt+A', run: () => { S.selKeys.clear(); for (const L of P.layers) { if (effLocked(L)) continue; for (const n in L.props) if (L.props[n].k) L.props[n].k.forEach(k => S.selKeys.add(keyRef(L, n, k))); } Timeline.draw(); EaseUI.refresh(); } },
  'edit.prefs': { label: 'Preferences…', run: () => prefsDialog() },
  'comp.settings': { label: 'Composition settings…', key: MODK + '+K', run: () => compSettingsDialog() },
  'comp.size': { label: 'Size presets', sub: RES_PRESETS.map(p => p === '-' ? '-' : { label: `${p[0]} × ${p[1]}${p[2] ? '  · ' + p[2] : ''}`, checked: () => P.w === p[0] && P.h === p[1], run: () => setCompSize(p[0], p[1]) }) },
  'comp.background': { label: 'Background color…', run: () => pickBackground() },
  'comp.transparent': { label: 'Transparent background (checkerboard)', checked: () => !P.bg, run: () => toggleTransparent() },
  'new.rect': newShapeCmd('rect'), 'new.ellipse': newShapeCmd('ellipse'), 'new.polygon': newShapeCmd('polygon'), 'new.star': newShapeCmd('star'), 'new.wave': newShapeCmd('wave'), 'new.burst': newShapeCmd('burst'), 'new.spiral': newShapeCmd('spiral'),
  ...Object.fromEntries(Object.keys(BOX_SHAPES).map((k) => ['new.' + k, newShapeCmd(k)])),
  'new.text': { label: 'Text', icon: 'text', run: () => View.textDown({ c: [P.w / 2, P.h / 2] }, true) },
  'new.path': { label: 'Path (Pen tool)', icon: 'pen', run: () => { setTool('pen'); toast('Click on the canvas to place nodes'); } },
  'new.particles': { label: 'Particle emitter', icon: 'particles', run: () => { const L = newLayer('particles', { name: 'Particles ' + (P.layers.filter(l => l.type === 'particles').length + 1), blend: 'add' }); applyPtPreset(L, 'sparkle'); setStatic(L, 'position', [P.w / 2, P.h / 2]); addLayer(L); commit('New particles'); UI.refreshAll(); } },
  'new.image': { label: 'Image…', icon: 'image', run: () => importFiles('Insert an image', KINDS.pictures) },
  'new.sound': { label: 'Sound…', icon: 'sound', run: () => importFiles('Insert a sound', KINDS.sounds) },
  'new.null': { label: 'Group (empty folder)', icon: 'folder', run: () => { const L = newLayer('null', { name: 'Group ' + (P.layers.filter(l => l.type === 'null').length + 1) }); setStatic(L, 'position', [P.w / 2, P.h / 2]); setStatic(L, 'anchor', [P.w / 2, P.h / 2]); addLayer(L); commit('New group'); } },
  'node.edit': { label: 'Edit nodes', run: () => enterNodeEdit(selLayer()), enabled: () => { const L = selLayer(); return !!L && (L.type === 'path' || L.type === 'shape'); } },
  'layer.toPath': { label: 'Convert shape to path', run: () => { const L = selLayer(); if (L && shapeToPath(L)) { commit('Convert to path'); UI.refreshAll(); } }, enabled: () => { const L = selLayer(); return !!L && L.type === 'shape'; } },
  'text.outline': { label: 'Text to shapes…', run: () => textToShapesDialog(), enabled: () => { const L = selLayer(); return !!L && L.type === 'text'; } },
  'layer.dup': { label: 'Duplicate', run: () => dupRepeat(false), enabled: needSel },
  'layer.dupRepeat': { label: 'Duplicate and repeat the last move', run: () => dupRepeat(true), enabled: needSel },
  'layer.del': { label: 'Delete layer(s)', run: () => { const ls = selLayers(); if (!ls.length) return; ls.forEach(L => removeLayer(L.id)); commit('Delete layer'); UI.refreshAll(); }, enabled: needSel },
  'layer.up': { label: 'Bring forward', run: () => { const ls = topSelLayers(); let m = false; for (const L of ls) m = moveAmongSiblings(L, -1) || m; if (m) { commit('Reorder'); UI.refreshAll(); } }, enabled: needSel },
  'layer.down': { label: 'Send backward', run: () => { const ls = [...topSelLayers()].reverse(); let m = false; for (const L of ls) m = moveAmongSiblings(L, 1) || m; if (m) { commit('Reorder'); UI.refreshAll(); } }, enabled: needSel },
  // Ctrl+A picks what you are working with: keyframes when keyframes are picked, otherwise every layer that can be selected
  // (shown and unlocked). While a path's nodes are being edited it picks that path's nodes (see app/keyboard.ts).
  'layer.selectAll': { label: 'Select all', run: () => { if (S.tool === 'motion' && Tools.motion.layer()) { Tools.motion.selectAll(); return; } if (S.selKeys.size) { runCmd('edit.allkeys'); return; } selectMany(selectableLayers().map(l => l.id), false); } },
  'layer.lock': { label: 'Lock selected layers', key: MODK + '+2', run: () => { const ls = selLayers(); if (!ls.length) return; for (const L of ls) L.locked = true; selectLayer(null); commit('Lock layers'); UI.refreshAll(); }, enabled: needSel },
  'layer.unlockAll': { label: 'Unlock all layers', key: MODK + '+Alt+2', run: () => { const ls = P.layers.filter(l => l.locked); if (!ls.length) return toast('No locked layers'); for (const L of ls) L.locked = false; commit('Unlock all layers'); UI.refreshAll(); }, enabled: () => P.layers.some(l => l.locked) },
  'tool.builder': { label: 'Shape builder', run: () => setTool('builder') },
  'path.combine': { label: 'Combine into one path', icon: 'nodeJoin', run: () => { const L = combinePaths(); if (!L) return; commit('Combine'); selectLayer(L.id); UI.refreshAll(); View.request(); }, enabled: () => canCombine() },
  'path.break': { label: 'Break path apart', icon: 'nodeBreak', run: () => { const ls = breakApart(); if (!ls.length) return; commit('Break apart'); selectMany(ls.map((l) => l.id), false); UI.refreshAll(); View.request(); }, enabled: () => canBreak() },
  'layer.group': { label: 'Group selection', icon: 'folder', run: () => { const ls = topSelLayers(); if (!ls.length) return; const G = groupLayers(ls); if (G) { S.sel = G.id; S.selSet = new Set([G.id]); commit('Group'); UI.refreshAll(); toast(`Grouped ${ls.length} layer${ls.length > 1 ? 's' : ''} into “${G.name}”`); } }, enabled: needSel },
  'layer.ungroup': { label: 'Ungroup', run: () => { const gs = topSelLayers().filter(isGroup); if (!gs.length) { toast('Select a group (folder) to ungroup'); return; } const kids = gs.flatMap(g => ungroupLayer(g) || []); selectMany(kids.map(k => k.id), false); commit('Ungroup'); UI.refreshAll(); }, enabled: () => topSelLayers().some(isGroup) },
  'layer.unparent': { label: 'Move out of group', run: () => { let m = false; for (const L of topSelLayers()) { const par = layerById(L.parent); if (par) m = moveLayersTo([L], par, 'before') || m; } if (m) { commit('Move out of group'); UI.refreshAll(); } }, enabled: () => !!(selLayer() && selLayer().parent) },
  'layer.center': { label: 'Center anchor point', run: () => { const L = selLayer(); if (L) { centerAnchor(L); commit('Center anchor'); UI.live(); } }, enabled: needSel },
  'layer.centerComp': { label: 'Center in canvas', run: () => { const L = selLayer(); if (L) { const ev = evalLayer(L, S.t), b = layerBounds(L, ev), m = layerWorld(L, S.t, ev), q = m.transformPoint(new DOMPoint(b.x + b.w / 2, b.y + b.h / 2)); const d = View.toParentDelta(L, [P.w / 2 - q.x, P.h / 2 - q.y]); setValue(L, 'position', [ev.position[0] + d[0], ev.position[1] + d[1]]); commit('Center layer'); UI.live(); } }, enabled: needSel },
  ...Object.fromEntries(MASK_PICKS.map(([k, label]) => ['mask.' + k, { label, run: () => maskCmd(k), enabled: () => !!maskLayerFor(k) }])),
  'path.followFirst': { label: 'Along the first selected', run: () => followCmd('first'), enabled: () => selectionOrder().length >= 2 },
  'path.followLast': { label: 'Along the last selected', run: () => followCmd('last'), enabled: () => selectionOrder().length >= 2 },
  'path.stop': { label: 'Stop moving along path', run: () => { let n = 0; for (const L of selLayers()) if (stopFollowing(L, S.t)) n++; if (n) { commit('Stop moving along path'); UI.refreshAll(); } }, enabled: () => selLayers().some(l => l.follow) },
  'mask.release': { label: 'Release mask', run: () => { const n = releaseMasks(); if (!n) return; commit('Release mask'); UI.refreshAll(); }, enabled: () => selectionHasMask() },
  'anim.rec': { label: 'Auto-key', key: 'Ctrl+K', run: () => toggleRec(), checked: () => S.rec },
  'anim.keyTouched': { label: 'Add a keyframe for the property changed last', key: 'K', run: () => { const r = keyTouched(); if (r === 'none') return toast('Change a property first: K keys the one you touched last'); if (r === 'there') return toast('That property already has a keyframe here'); commit('Keyframe'); UI.refreshAll(); } },
  'anim.even': { label: 'Even out keyframes', run: () => retime('even') },
  'anim.spread': { label: 'Spread keyframes across the composition', run: () => retime('spread') },
  'anim.stretch': { label: 'Stretch keyframes to the composition (keep timing)', run: () => retime('stretch') },
  'layer.startHere': { label: 'Move layer start to playhead', key: '[', run: () => life('startHere') },
  'layer.endHere': { label: 'Move layer end to playhead', key: ']', run: () => life('endHere') },
  'layer.trimIn': { label: 'Trim layer start to playhead', key: 'Alt+[', run: () => life('trimIn') },
  'layer.trimOut': { label: 'Trim layer end to playhead', key: 'Alt+]', run: () => life('trimOut') },
  'layer.fullLength': { label: 'Reset layer to full length', run: () => life('full') },
  'anim.smooth': { label: 'Smooth selected keyframes', key: 'F9', run: () => { if (!S.selKeys.size) return toast('Select keyframes first'); EaseUI.set(EASES.smooth.slice(), true); EaseUI.refresh(); } },
  'anim.flow': { label: 'Flow through selected keyframes (no stop)', run: () => EaseUI.apply('flow') },
  'lib.graphic': { label: 'Layers and their animation', run: () => LibraryPanel.save('graphic'), enabled: needSel },
  'lib.anim': { label: 'Animation', run: () => LibraryPanel.save('anim'), enabled: needSel },
  'lib.fx': { label: 'Effects', run: () => LibraryPanel.save('fx'), enabled: needSel },
  'lib.style': { label: 'Style (fills and strokes)', run: () => LibraryPanel.save('style'), enabled: needSel },
  'lib.color': { label: 'Color', run: () => LibraryPanel.save('color'), enabled: needSel },
  'lib.text': { label: 'Text style', run: () => LibraryPanel.save('text'), enabled: () => selLayer()?.type === 'text' },
  'lib.unlink': { label: 'Unlink from the library', run: () => { for (const l of selLayers()) delete l.lib; commit('Unlink copy'); UI.refreshAll(); LibraryPanel.fill(); }, enabled: () => selLayers().some(l => l.lib) },
  'file.video': { label: 'Export video or GIF…', icon: 'video', run: () => videoDialog() },
  'anim.graph': { label: 'Graph editor', icon: 'graph', run: () => Graph.toggle(), checked: () => Graph.on },
  'marker.add': { label: 'Add marker at the playhead…', icon: 'marker', run: () => void addMarker() },
  'marker.prev': { label: 'Previous marker', run: () => jumpMarker(-1), enabled: () => markers().length > 0 },
  'marker.next': { label: 'Next marker', run: () => jumpMarker(1), enabled: () => markers().length > 0 },
  'marker.clips': { label: 'Make sheet clips from the markers', run: () => markersToClips(), enabled: () => markers().length > 0 },
  'marker.clear': { label: 'Delete all markers', run: () => { delete P.markers; commit('Delete markers'); Timeline.draw(); }, enabled: () => markers().length > 0 },
  'layer.solo': { label: 'Show only this layer (again: show all)', run: () => { const L = selLayer(); if (!L) return; const on = soloLayer(L); commit(on ? 'Show only this layer' : 'Show layers again'); UI.refreshAll(); }, enabled: needSel },
  'layer.mblur': { label: 'Motion blur', run: () => { const ls = selLayers(); setBlur(ls, !ls.every(l => l.mblur)); }, checked: () => { const ls = selLayers(); return !!ls.length && ls.every(l => l.mblur); }, enabled: needSel },
  'comp.mblur': { label: 'Motion blur in this composition', checked: () => !P.noBlur, run: () => { if (P.noBlur) delete P.noBlur; else P.noBlur = true; commit('Motion blur'); UI.refreshAll(); } },
  'anim.linear': { label: 'Linear selected keyframes', run: () => { EaseUI.set(EASES.linear.slice(), true); EaseUI.refresh(); } },
  'anim.hold': { label: 'Hold selected keyframes', run: () => { EaseUI.set('hold', true); EaseUI.refresh(); } },
  'anim.reverse': { label: 'Time-reverse selected keyframes', run: () => { const l = selKeysList(); if (l.length < 2) return toast('Select 2+ keyframes'); const lo = Math.min(...l.map(o => o.k.t)), hi = Math.max(...l.map(o => o.k.t)); l.forEach(o => o.k.t = lo + hi - o.k.t); for (const L of P.layers) for (const n in L.props) if (L.props[n].k) sortKeys(L.props[n]); commit('Reverse keyframes'); UI.live(); } },
  'anim.loopEnd': { label: 'Make loop (copy first keys to end)', run: () => { const L = selLayer(); if (!L) return; for (const n of animatedProps(L)) { const p = L.props[n], f = p.k[0], end = P.duration; p.k = p.k.filter(k => Math.abs(k.t - end) >= EPS()); p.k.push({ id: uid('k'), t: end, v: deep(f.v), e: deep(f.e) }); sortKeys(p); } commit('Make loop'); UI.refreshAll(); toast('Last frame now matches the first'); }, enabled: needSel },
  'view.fit': { label: 'Zoom to fit', key: MODK + '+0', run: () => View.fit() },
  'view.100': { label: 'Actual pixels (100%)', key: MODK + '+1', run: () => View.actual() },
  'view.zin': { label: 'Zoom in', key: MODK + '+=', run: () => View.zoomStep(1) },
  'view.zout': { label: 'Zoom out', key: MODK + '+-', run: () => View.zoomStep(-1) },
  'view.grid': { label: 'Show grid', key: MODK + "+'", checked: () => compGrid().show, run: () => { patchGrid({ show: !compGrid().show }); View.request(); UI.statusChips(); if (!S.sel) Props.build(); } },
  'view.snap': { label: 'Snapping', key: MODK + '+;', checked: () => Prefs.snap, run: () => { Prefs.snap = !Prefs.snap; savePrefs(); UI.statusChips(); toast(Prefs.snap ? 'Snapping on' : 'Snapping off'); } },
  'view.snapNodes': { label: 'Snap to nodes', checked: () => snapO().point, run: () => { const on = !snapO().point; Object.assign(snapO(), { point: on, smooth: on }); savePrefs(); } },
  'view.snapGrid': { label: 'Snap to grid', checked: () => snapO().grid, run: () => { snapO().grid = !snapO().grid; savePrefs(); if (snapO().grid && !compGrid().show) { patchGrid({ show: true }); View.request(); UI.statusChips(); } } },
  'view.gridSize': { label: 'Grid settings…', run: () => openStatusPop('grid') },
  'view.snapSettings': { label: 'Snapping settings…', run: () => openStatusPop('snap') },
  'view.rulers': { label: 'Rulers & guides', key: '', checked: () => Prefs.rulers !== false, run: () => { Prefs.rulers = Prefs.rulers === false; savePrefs(); View.request(); UI.statusChips(); } },
  'view.onion': { label: 'Onion skin', checked: () => onionO().on, run: () => { Prefs.onionO = Object.assign(onionO(), { on: !onionO().on }); savePrefs(); View.request(); UI.statusChips(); } },
  'view.clearGuides': { label: 'Delete all guides', enabled: () => (P.guides || []).length > 0, run: () => { P.guides = []; commit('Delete guides'); View.request(); } },
  'view.lockGuides': { label: 'Lock guides', checked: () => !!Prefs.lockGuides, run: () => { Prefs.lockGuides = !Prefs.lockGuides; savePrefs(); } },
  'view.mode': { label: 'Animate / Sheet', key: 'Tab', run: () => setMode(S.mode === 'animate' ? 'sheet' : 'animate') },
  'view.theme': { label: 'Theme', get sub() { return [...allThemes().map((t) => ({ label: t.name, run: () => setTheme(t.id), checked: () => Prefs.theme === t.id })), '-', { label: 'Darker', key: 'Shift+F1', run: () => cycleTheme(-1) }, { label: 'Lighter', key: 'Shift+F2', run: () => cycleTheme(1) }]; } },
  'view.checkerColor': { label: 'Checkerboard…', run: () => prefsDialog('canvas') },
  'help.keys': { label: 'Keyboard shortcuts…', run: () => keysDialog() },
  'app.quick': { label: 'Quick search…', icon: 'search', run: () => quickSearch('all') },
  'app.actions': { label: 'Quick actions…', run: () => quickSearch('action') },
  'help.updates': { label: 'Check for updates…', run: () => void updates.check(true) },
  'help.about': { label: `About ${BRAND.name}`, run: () => aboutDialog() },
};
export function cmdItem(id) { const c = CMDS[id]; return c ? c : null; }
/** What still works on the Home page, where no composition is in front. */
const HOME_SAFE = /^(file\.(new|open|home|demos)|edit\.prefs|help\.|view\.theme|theme\.|window\.(nextDoc|prevDoc))/;
export const offOnHome = (id: string) => Docs.home && !HOME_SAFE.test(id);
export function runCmd(id) { const c = CMDS[id]; if (c && !offOnHome(id) && (!c.enabled || c.enabled())) c.run(); }

/** Mask the selection with one of its layers (Layer › Mask). */
function maskCmd(k) {
  const r = maskSelection(k);
  if (!r) return toast('Select two or more layers: one masks the others');
  commit('Mask'); UI.refreshAll(); View.request();
  toast(`“${r.mask.name}” now masks ${r.count} layer${r.count === 1 ? '' : 's'}`);
}
/** The other selected layers move along the first (or last) selected one's outline. */
function followCmd(which: 'first' | 'last') {
  const ls = selectionOrder();
  if (ls.length < 2) return toast('Select the layers to move and the path layer');
  const T = which === 'first' ? ls[0] : ls[ls.length - 1];
  const movers = ls.filter(l => l !== T && pathCandidates(l).includes(T));
  if (!movers.length) return toast(`“${T.name}” can’t carry these layers`);
  for (const L of movers) followPath(L, T);
  commit('Move along path'); UI.refreshAll(); View.request();
  toast(`${movers.length === 1 ? `“${movers[0].name}” moves` : `${movers.length} layers move`} along “${T.name}” — set the timing with Path progress`);
}

/** Retime keyframes (see anim/timing.ts) as one undo step. */
function retime(mode: Retime) {
  const n = retimeKeys(mode);
  if (!n) return toast('Needs keyframes at two or more different times');
  commit(mode === 'even' ? 'Even out keyframes' : mode === 'spread' ? 'Spread keyframes' : 'Stretch keyframes'); UI.refreshAll();
  toast(`${mode === 'even' ? 'Evened out' : mode === 'spread' ? 'Spread' : 'Stretched'} ${n} keyframe times`);
}
function life(what: Parameters<typeof setLife>[0]) {
  const { count, stopped } = setLife(what);
  if (!count) return toast('Select a layer first');
  if (stopped) toast('Stopped at the end of the timeline — trim the layer first to move it further');
  commit('Layer timing'); UI.refreshAll();
}
