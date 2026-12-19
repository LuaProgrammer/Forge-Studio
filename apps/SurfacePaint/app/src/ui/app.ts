import { pathBar } from './pathbar';
import { extensionItems, installExtensions } from './extensions';
import { addExtraCommand, removeExtraCommand } from './shortcuts';
import { mountDecalBar } from './decalbar';
import { mountQuickChip } from '../layers/quickmask';
import { UV_CHECKS, uvCheck, setUVCheck, refreshUVCheck, placeLegend as placeUVLegend, type UVCheck } from '../viewport/uvcheck';
import { uvEditButton, uvPanelDefs, uvToolStrip, uvToolbar, uvBgMenuItems } from '../uvedit';
import { bg2DButton } from './bg2d';
import { SEL, deselect, invertSelection } from '../painting/selection';
import { isAssetFileName, importAssetFiles, readAssetFile, pickAssetFiles } from '../library/assetfile';
import { BRAND } from '../brand';
// Window layout, Substance-style: menu bar, tool options bar, Properties dock + tool strip on the left,
// 2D | 3D viewports in the middle, Texture Set List / Layers / Texture Set Settings on the right,
// and an icon bar on the far right that opens the Shelf, Display settings, History and Log.
import './colorpicker';   // the app's own color picker for every color swatch
import { mountMatLab, matLabPanelDefs, openMatLab, openMaterialGraph, matLabActive, matLabTitle, saveFile as saveMaterialFile } from '../proc/matlab';
import { maskView, setMaskView, showDropPart, hideDropPart } from '../viewport/viewport';
import { displayUrl } from '../painting/procbrush';
import { procGear, procTypeThumb } from '../painting/procpanel';
import { badged } from './badges';
import { PROC_DEFS, newProc } from '../painting/procbrush';
import { openSymPanel } from '../painting/sympanel';
import { symActive } from '../painting/symmetry';
import { S, S0, ToolId, Layer, activeLayer, CH, CH_LABEL, CH_DOT , toolLock } from '../core/state';
import { GPU } from '../gl/gpu';
import { TS, switchSet } from '../layers/sets';
import { wireSet, setAtScreen, setNotice } from '../viewport/sethighlight';
import { RES, requestRender, meshMaps } from '../core/core';
import { M } from '../core/model';
import { H, history } from '../core/history';
import { applyPath, removeLastPathPoint, raycastAt } from '../painting/stroke';
import { pathEdit, clearOrDeletePath, finishPath, canLivePath } from '../paths/paths';
import { xsel, clearXform, selectAllPoints } from '../paths/pathshape';
import { arcPlace, sunDirection, setSunDirection } from '../viewport/viewport';
import { path as pathData } from '../painting/stroke';
import { cameraPresets, applyCameraPreset, saveCameraPreset, deleteCameraPreset, renameCameraPreset, thumbnailCamera, setThumbnailCamera } from '../viewport/campresets';
import { projectCams, projectKind } from '../library/previewmodels';
import { getSplit, setSplit, deletePathPoint } from '../viewport/viewport';
import { VIEWS, setAlt, frameModel, setViewMode, frame2D, viewRects, swapViews, resetCameraAngle, setNav, navMode, setSpace } from '../viewport/viewport';
import { isOnline, api } from '../io/api';
import { library } from '../io/library';
import { autosaveTime } from '../io/project';
import { exportSingle, MAPS } from '../io/export';
import { openMeshFiles, MESH_EXT, meshFromFiles } from '../io/meshio';
import { addHighPoly } from '../baking/bake';
import { PREFS, setPrefs, keepPrefs } from '../core/prefs';
import { GZ, setGizmoMode, setGizmoSpace, toggleGizmo, flipDecal, resetDecalTransform } from '../decals/decalgizmo';
import { openProjectBlob } from '../io/project';
import { bus, h, esc, clamp, fmtAgo, randKey } from '../util';
import { embedBlobs } from '../core/textures';
import { icon } from './icons';
import { slider, iconBtn, showMenu, closeMenus, MenuItem, refreshWidgets, seg, showMenuBeside, toggleRow } from './widgets';
import { mountLayers, ASSET_MIME, renameActive } from '../layers/layerspanel';
import { mountProperties, POLY_MODES, propSearch, propMenu } from './properties';
import { mountStencilOverlay, mountScreenStencil } from '../painting/painttools';
import { attachToolCard } from './toolcards';
import { mountTextureSet, mountDisplay, mountTexSetList, mountHistory, mountLog } from './settingspanels';
import { mountBake } from '../baking/bakemode';
import { initDock, togglePanel, showPanel, closePanel, panelList, applyWorkspace, resetWorkspace, saveWorkspaceAs, manageWorkspaces, workspaceNames, currentWorkspace, type Layout } from './dock';
import { updateNotice } from '@forge/controls/updates';
import { barZone, movableBar, placeBar, stripZone, toolsZone } from '@forge/controls/barmove';
import { ToolPanel } from '@forge/controls/toolbox';
import type { ToolsSlot } from '@forge/controls/workspace';
import { mountShelf, findAsset } from '../library/shelf';
import { startScreen, startScreenWindow } from './startscreen';
import { allThemes, themeSwatch } from './theme';
import { confirmDiscard, newProjectDialog, openProjectDialog, exportDialog, shortcutsDialog, robloxHelp, libraryHelp, aboutDialog, addHighPolyDialog, preferencesDialog } from './dialogs';
import { clipboardInfo } from '../layers/multi';
import { DEC } from '../decals/decals';
import { isDrawingFile } from '../decals/drawing';
import { drawingOn } from '@forge/drawing/exchange';
import { registerCommands, dispatch } from './shortcuts';
import { workspaceTabs, tabHooks } from './wstabs';
import { HIDDEN, showAllParts, invertHidden } from '../viewport/hideparts';
import { onlyShownParts } from '../layers/geomask';
import { updateGradient } from '../painting/gradlive';
import { openPalette, paletteSources } from './palette';
import { decalKey } from '../decals/decaltool';
import { toast } from './toast';
import * as C from './commands';
import { hiddenParts, setParts, setAllParts, invertParts } from '../layers/geomask';

const TOOLS: { id: ToolId; icon: string; label: string; keys: string }[] = [
  { id: 'brush', icon: 'brush', label: 'Paint', keys: '1 or B' }, { id: 'eraser', icon: 'eraser', label: 'Eraser', keys: '2 or E' },
  { id: 'path', icon: 'path', label: 'Path', keys: '3 or P' }, { id: 'poly', icon: 'poly', label: 'Polygon fill', keys: '4 or G' },
  { id: 'decal', icon: 'decal', label: 'Decals and text', keys: '5 or D' }, { id: 'sun', icon: 'sun', label: 'Sun light: click where the sun should shine', keys: '6 or U' }, { id: 'geo', icon: 'geomask', label: 'Geometry mask', keys: '7 or K' },
  { id: 'stencil', icon: 'projection', label: 'Projection: paint an image through the brush', keys: '8 or J' }, { id: 'clone', icon: 'clone', label: 'Clone: Ctrl+click a source, then paint', keys: '9 or O' },
  { id: 'smudge', icon: 'smudge', label: 'Smudge: smear the paint', keys: '0 or N' }, { id: 'particle', icon: 'particle', label: 'Particle brush', keys: 'Q' },
  { id: 'cfill', icon: 'cfill', label: 'Fill by color: click a color to fill everywhere it is', keys: 'V' },
  { id: 'hide', icon: 'eyeOff', label: 'Hide parts: click a part to hide it · Alt+H shows all', keys: 'Y' },
  { id: 'gradient', icon: 'gradtool', label: 'Gradient: drag across the model or the 2D view', keys: 'T' },
  { id: 'picker', icon: 'picker', label: 'Material picker', keys: 'I' },
];

let appRoot: HTMLElement;
export function buildApp(root: HTMLElement) {
  // safety net: if any part of the frame (not a scrolling list) gets scrolled anyway, put it straight back
  const FRAME = 'html, body, #app, .main, .center, .viewport, .dock, .dock-col, .dock-groups, .dock-group, .dock-body.fill, .panel';
  document.addEventListener('scroll', (e) => {
    const t = (e.target === document ? document.scrollingElement : e.target) as HTMLElement | null;
    if (t && t.matches?.(FRAME) && (t.scrollTop || t.scrollLeft)) { t.scrollTop = 0; t.scrollLeft = 0; }
  }, true);
  appRoot = root;
  const canvas = h('canvas#gl', { tabindex: 0, 'aria-label': 'Viewport' }) as HTMLCanvasElement;
  const menubar = h('header.menubar');
  const toolprops = h('div.toolprops');

  // panels (each lives in the dock: tabs, columns, floating windows or the side bar)
  const propsHead = h('div.prop-head');
  const propsPreview = h('div.pv', { hidden: true }, h('canvas.pv-stroke', { 'aria-label': 'Brush stroke preview' }), h('canvas.pv-mat', { 'aria-label': 'Material preview' }));
  const propsBody = h('div.dock-body.props');
  const propsPanel = h('div.pcol.propcol', {}, h('div.prop-top', {}, propsHead, h('div.prop-find', {}, propSearch.el, propMenu())), propsPreview, propsBody);
  // a low panel (docked under the viewport) gives its height to the sections: no preview, name and search on one line
  new ResizeObserver(() => { const low = propsPanel.clientHeight > 0 && propsPanel.clientHeight < 300; if (low !== propsPanel.classList.contains('low')) propsPanel.classList.toggle('low', low); }).observe(propsPanel);
  const tslBody = h('div.tsl');
  const layersTitle = h('span', { text: 'Layers' });
  const layersBody = h('div.pane.layers-pane');
  const layersPanel = h('div.pcol', {}, layersBody);
  const tssBody = h('div.dock-body.tss');
  const shelf = h('div.pcol.shelf', { 'aria-label': 'Shelf' });
  const flyPanes: Record<string, HTMLElement> = { display: h('div.dock-body'), history: h('div.dock-body'), log: h('div.dock-body') };

  // center: viewport (one canvas, two views)
  const vpBars = h('div.vp-bars');
  const hint = h('div.vp-hint');
  const dropzone = h('div.dropzone', { hidden: true });
  const modeBadge = h('div.mode-badge', { hidden: true, text: 'Baking mode' });
  // no project open: the start screen (recent projects, New / Open, sample projects) fills the viewport
  const startHooks = { newProject: () => newProjectDialog(), openProject: () => openProjectDialog(), confirmDiscard };
  const openStartWindow = () => startScreenWindow(startHooks);
  tabHooks.newTab = openStartWindow;
  const empty = h('div.vp-empty', {}, startScreen(startHooks));
  // baking mode, laid out like Substance: its own panels on the left, overlays on the viewport
  const bk = { bakers: h('div.bk-body.bk-list'), settings: h('div.bk-body.bk-set'), crumb: h('div.bk-crumbs'), log: h('div.bk-logpane'), viz: h('div.bake-viz'), show: h('div.bake-show'), actions: h('div.bake-actions') };
  const bkPane = (title: string, ...body: HTMLElement[]) => h('section.bk-pane', {}, h('div.bk-head', {}, h('span.bk-title', { text: title })), ...body);
  const bakeWs = h('div.bake-ws', { hidden: true },
    bkPane('Mesh map bakers', bk.bakers), bkPane('Mesh map settings', bk.crumb, bk.settings), h('div.bk-logwrap', {}, bkPane('Baking log', bk.log)));
  const bakeOverlay = h('div.bake-overlay', { hidden: true }, bk.viz, bk.show, bk.actions);
  // the bar between the 2D and the 3D view (side by side): drag it to give one of them more room
  const vpSplit = h('div.vp-split', { title: 'Drag to resize the 2D and 3D views · double-click: back to the default', hidden: true });
  vpSplit.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); vpSplit.setPointerCapture(e.pointerId); vpSplit.classList.add('drag');
    const mv = (ev: PointerEvent) => { const r = viewport.getBoundingClientRect(); setSplit((ev.clientX - r.left) / Math.max(1, r.width)); };
    const up = () => { vpSplit.removeEventListener('pointermove', mv); vpSplit.removeEventListener('pointerup', up); vpSplit.classList.remove('drag'); };
    vpSplit.addEventListener('pointermove', mv); vpSplit.addEventListener('pointerup', up);
  });
  vpSplit.addEventListener('dblclick', (e) => { e.preventDefault(); setSplit(null); });
  const placeSplit = () => { vpSplit.hidden = S.disp.viewMode !== 'split' || S.mode === 'bake' || !M.model; vpSplit.style.left = `calc(${getSplit() * 100}% - 3px)`; };
  bus.on('viewrects', placeSplit); bus.on('display', placeSplit); bus.on('mode', placeSplit); bus.on('model', placeSplit); bus.on('project', placeSplit);
  const viewport = h('div.viewport', {}, canvas, vpSplit, vpBars, hint, modeBadge, empty, dropzone, bakeOverlay, h('div.vp-loading', { hidden: true, text: 'Working…' }));
  setTimeout(placeSplit, 0);
  // with nothing open, the start screen is all there is: no workspace's panels behind it (body.home)
  const updEmpty = () => { const was = empty.hidden; empty.hidden = !!M.model; document.body.classList.toggle('home', !empty.hidden && !matLabActive()); if (was && !empty.hidden) (empty.firstElementChild as any)?.reload?.(); };
  bus.on('project', updEmpty); bus.on('model', updEmpty); updEmpty();
  // the frame around the viewport, as in the other apps: docks, the panel strip, the Tools panel and the tool bar, all movable
  const host = initDock([
    { id: 'properties', title: 'Properties', icon: 'sliders', el: propsPanel },
    { id: 'texsetlist', title: 'Texture sets', icon: 'texset', el: tslBody, apps: ['main', 'uv'] },
    { id: 'layers', title: 'Layers', icon: 'layers', el: layersPanel, titleEl: layersTitle },
    { id: 'texset', title: 'Set settings', icon: 'settings', el: tssBody },
    { id: 'shelf', title: 'Assets', icon: 'shelf', el: shelf, apps: ['main', 'lab', 'graph'] },
    ...matLabPanelDefs(),
    { id: 'display', title: 'Display', icon: 'display', el: flyPanes.display, apps: ['main', 'uv'] },
    { id: 'history', title: 'History', icon: 'history', el: flyPanes.history },
    { id: 'log', title: 'Log', icon: 'log', el: flyPanes.log, apps: ['main', 'uv'] },
    ...(() => { try { return uvPanelDefs(); } catch (e) { console.error(e); return []; } })(),
  ]);
  const center = h('div.center', {}, host.top, viewport, host.bottom);
  const tools = buildTools();
  tools.onColumns = (n) => host.set({ toolsColumns: n });
  const row = () => ({ main, left: host.left, strip: stripWrap });
  const toolsWrap = movableBar('tools', tools.el, (at, pos, slot) => host.set(at === 'float' ? { toolsAt: 'float', toolsPos: pos } : { toolsAt: (slot ?? 0) <= 1 ? 'left' : 'right', toolsSlot: (slot ?? 0) as ToolsSlot }), (x, y) => toolsZone(row(), x, y));
  const stripWrap = movableBar('strip', host.strip, (at, pos, slot) => host.setStrip(at === 'float' ? { stripAt: 'float', stripPos: pos } : { stripAt: 'dock', stripSlot: (slot ?? 2) as ToolsSlot }), (x, y) => stripZone(row(), x, y));
  const barsTop = h('div.bar-dock.top'), barsBottom = h('div.bar-dock.bottom');
  const controlWrap: HTMLElement = movableBar('control', toolprops, (at, pos) => host.set({ controlAt: at === 'bottom' || at === 'float' ? at : 'top', controlPos: pos }), (_x, y) => barZone(main, { top: barsTop, bottom: barsBottom }, controlWrap, y));
  const status = h('footer.status');
  const main = h('div.main', {}, bakeWs, toolsWrap, host.left, center, stripWrap, host.right);
  root.classList.add('app');
  root.append(menubar, barsTop, main, barsBottom, status, host.layer);
  const applyLayout = (l: Layout) => {
    const ts = l.toolsSlot ?? 0, ss = l.stripSlot ?? 2;
    placeBar(toolsWrap, l.toolsAt === 'float' ? 'float' : 'left', l.toolsPos); toolsWrap.dataset.slot = String(ts); toolsWrap.dataset.at = l.toolsAt === 'float' ? 'float' : ts <= 1 ? 'left' : 'right';
    placeBar(stripWrap, l.stripAt === 'float' ? 'float' : 'left', l.stripPos); stripWrap.dataset.slot = String(ss); stripWrap.dataset.at = l.stripAt === 'float' ? 'float' : ss <= 1 ? 'left' : 'right';
    stripWrap.hidden = !l.strip.length;
    const at = l.controlAt ?? 'top'; placeBar(controlWrap, at, l.controlPos); (at === 'bottom' ? barsBottom : barsTop).append(controlWrap);
    tools.setColumns(l.toolsColumns ?? 1);
  };
  host.onLayout = applyLayout; applyLayout(host.layout);
  mountMatLab(viewport);

  buildMenubar(menubar, host.switcher()); buildToolprops(toolprops);
  mountProperties(propsHead, propsPreview, propsBody); mountStencilOverlay(); mountScreenStencil(); mountQuickChip(() => C.quickMask()); mountDecalBar();
  mountTexSetList(tslBody); mountLayers(layersBody); mountTextureSet(tssBody);
  mountDisplay(flyPanes.display); mountHistory(flyPanes.history); mountLog(flyPanes.log);
  mountBake(bk);
  mountShelf(shelf);
  bus.on('fly', (f: string) => togglePanel(f));
  bus.on('toggle-shelf', () => togglePanel('shelf'));

  let viewBeforeBake: '3d' | 'split' | '2d' | null = null;
  const applyMode = () => {
    const bake = S.mode === 'bake';
    root.classList.toggle('bake-mode', bake);
    bakeWs.hidden = !bake; bakeOverlay.hidden = !bake;
    // like Substance, baking shows the 3D view only; painting gets the previous layout back
    if (bake && S.disp.viewMode !== '3d') { viewBeforeBake = S.disp.viewMode; setViewMode('3d', false); }
    else if (!bake && viewBeforeBake) { setViewMode(viewBeforeBake); viewBeforeBake = null; }
    modeBadge.hidden = true;
    if (!bake) bus.emit('layer-props');
    buildToolprops(toolprops); buildVpBars(vpBars); renderHint(hint);
    requestAnimationFrame(() => { requestRender(); bus.emit('viewrects'); });
  };
  bus.on('mode', applyMode); applyMode();

  setupDrops(viewport, dropzone); setupShortcuts(canvas);
  buildStatus(status); renderHint(hint);
  bus.on('tool', () => { renderHint(hint); buildToolprops(toolprops); tools.onTool(S.tool); });
  bus.on('set-tool', (t: ToolId) => C.setTool(t));
  bus.on('brush', () => { buildToolprops(toolprops); if (snapShown !== S.snap.on) { snapShown = S.snap.on; buildVpBars(vpBars); } });
  // symmetry: only the toolbar's buttons change (a moving plane does not need the bar rebuilt)
  bus.on('sym', () => { const k = JSON.stringify([S.sym.on, S.sym.x, S.sym.y, S.sym.z, S.sym.radial, S.sym.rCount, S.sym.rAxis]); if (k !== symKey) { symKey = k; buildVpBars(vpBars); } });
  bus.on('layers', () => { if (strokeGoes() !== goesShown) buildToolprops(toolprops); });
  bus.on('paths', () => { if (S.tool === 'path') buildToolprops(toolprops); });
  bus.on('decal-sel', () => { if (S.tool === 'decal') { buildToolprops(toolprops); buildVpBars(vpBars); } });
  bus.on('gizmo', () => { if (S.tool === 'decal') buildToolprops(toolprops); });
  bus.on('sun', () => refreshWidgets());
  for (const ev of ['geo', 'layers', 'texset-switch']) bus.on(ev, () => { if (S.tool === 'geo') buildToolprops(toolprops); });
  bus.on('hidden-parts', () => { if (S.tool === 'hide') buildToolprops(toolprops); });
  bus.on('display', () => { buildVpBars(vpBars); buildToolprops(toolprops); });
  bus.on('project', () => buildToolprops(toolprops));
  bus.on('nav', () => buildVpBars(vpBars));
  bus.on('tool', () => buildVpBars(vpBars));
  bus.on('viewrects', () => placeVpBars(vpBars));
  // Hide parts: a chip over the 3D view while anything is hidden, whatever the tool (click: show everything)
  const hideChip = h('button.vp-hidechip', { type: 'button', hidden: true, onclick: () => showAllParts() });
  viewport.append(hideChip);
  bus.on('hidden-parts', () => {
    hideChip.hidden = !HIDDEN.size;
    hideChip.innerHTML = icon('eyeOff', 13) + `<span>${HIDDEN.size} part${HIDDEN.size === 1 ? '' : 's'} hidden</span><b>Show all</b><kbd>Alt+H</kbd>`;
    hideChip.title = 'Hidden: ' + [...HIDDEN].join(', ') + '\nClick (or Alt+H) to show every part';
    placeVpBars(vpBars);
  });
  // a selection limits painting: say so over the 2D view while one is active (✕ drops it)
  const selChip = h('div.vp-selchip', { hidden: true, title: 'Painting, fills and gradients stay inside the selection' });
  viewport.append(selChip);
  bus.on('selection', () => {
    selChip.hidden = !SEL.on; selChip.innerHTML = ''; if (S.tool === 'select') buildToolprops(toolprops);
    selChip.append(h('span', { html: icon('sLasso', 13) }), h('span', { text: 'Painting inside the selection' }), h('button', { type: 'button', title: 'Drop the selection', html: icon('close', 11), onclick: () => deselect() }));
    placeVpBars(vpBars);
  });
  window.addEventListener('resize', () => placeVpBars(vpBars));
  bus.on('server', (on: boolean) => { if (!on) toast(`Lost the connection to the ${BRAND.name} server. Saving and exports will download instead until it is back.`, 'bad', undefined, 8000); buildStatus(status); });
  buildVpBars(vpBars);
  return canvas;
}

// ---------------------------------------------------------------- menus
/** F1 2D / 3D, F2 2D only, F3 3D only (the number matches the view), F4 swap, with the pointer over the viewport;
 *  anywhere else F2 renames the selected layer. */
let hoverEl: Element | null = null;
document.addEventListener('pointermove', (e) => { hoverEl = e.target as Element; }, { passive: true, capture: true });
/** The pointer is over the viewport (where F1–F4 switch the views). */
const overViewport = () => !!hoverEl?.closest?.('.viewport');
const overLayers = () => !!hoverEl?.closest?.('.dock-body.fill')?.querySelector('.layers');
const VIEW_MODES: { v: '3d' | 'split' | '2d'; l: string; key: string; icon: string }[] = [
  { v: 'split', l: '2D / 3D', key: 'F1', icon: 'split' }, { v: '2d', l: '2D only', key: 'F2', icon: 'square' }, { v: '3d', l: '3D only', key: 'F3', icon: 'cube' },
];
function viewModeItems(): MenuItem[] {
  return [...VIEW_MODES.map((m) => ({ label: m.l, key: m.key, icon: m.icon, checked: S.disp.viewMode === m.v, run: () => setViewMode(m.v) })),
    { sep: true }, { label: 'Swap 2D and 3D', key: 'F4', checked: S.disp.swap, disabled: S.disp.viewMode !== 'split', run: swapViews }];
}
/** Camera presets (Substance's saved cameras): go to one, save the current view, update, rename or delete. */
function cameraMenu(): MenuItem[] {
  const list = cameraPresets(); const tc = thumbnailCamera();
  const ask = (title: string, value: string, ok: string) => C.askText(title, 'Name', value, ok);
  const path = projectCams.path;
  const useFor = (keys: string[], what: string) => () => {
    if (!path) return;
    setPrefs(Object.fromEntries(keys.map((k) => [k, projectKind(path, '')])));
    toast(`${what} thumbnails are drawn through this project's thumbnail camera (Preferences › Thumbnails to change).`, 'ok', undefined, 6000);
  };
  return [
    { head: 'Camera presets' },
    ...(list.length ? list.map((p) => ({ label: p.name, icon: 'camera', key: p.thumb ? 'Thumbnail' : '', disabled: !M.model, run: () => applyCameraPreset(p) })) : [{ label: 'No saved cameras yet', disabled: true }]),
    { sep: true },
    { label: 'Save current view as…', disabled: !M.model, run: async () => { const n = await ask('Save camera preset', 'Camera ' + (list.length + 1), 'Save'); if (n?.trim()) { saveCameraPreset(n); toast('Saved camera “' + n.trim() + '”', 'ok'); } } },
    { label: 'Save current view as thumbnail camera', disabled: !M.model, run: () => { const n = tc?.name || 'Thumbnail'; saveCameraPreset(n, true); toast(`Saved “${n}” as the thumbnail camera: the project's picture is taken through it when you save.`, 'ok', undefined, 6000); } },
    { label: 'Update with current view', disabled: !list.length, sub: () => list.map((p) => ({ label: p.name, run: () => { saveCameraPreset(p.name); toast('Updated camera “' + p.name + '”', 'ok'); } })) },
    { label: 'Thumbnail camera', disabled: !list.length, sub: () => [
      ...list.map((p) => ({ label: p.name, checked: !!p.thumb, run: () => setThumbnailCamera(p.name) })),
      { sep: true }, { label: 'None (the view as it is)', checked: !tc, run: () => setThumbnailCamera(null) }] },
    { label: 'Draw Library thumbnails through it', disabled: !tc || !path, sub: () => [
      { label: 'Smart materials', run: useFor(['smartModel'], 'Smart material') },
      { label: 'Materials', run: useFor(['matModel'], 'Material') },
      { label: 'Generators and filters', run: useFor(['genModel', 'filterModel'], 'Generator and filter') },
      { label: 'All of them', run: useFor(['matModel', 'smartModel', 'genModel', 'filterModel'], 'Library') }] },
    { label: 'Rename', disabled: !list.length, sub: () => list.map((p) => ({ label: p.name, run: async () => { const n = await ask('Rename camera preset', p.name, 'Rename'); if (n) renameCameraPreset(p.name, n); } })) },
    { label: 'Delete', disabled: !list.length, sub: () => list.map((p) => ({ label: p.name, run: () => { deleteCameraPreset(p.name); toast('Deleted camera “' + p.name + '”'); } })) },
    { sep: true },
    { label: 'Reset camera', disabled: !M.model, run: resetCameraAngle },
  ];
}
let notice: ReturnType<typeof updateNotice> | null = null;
/** The update button. This app's window can't say whether a link found a program: the launcher coming to the front (or
 *  Windows asking about it) takes the focus, so that is the sign. */
const updates = () => (notice ||= updateNotice({
  app: 'SurfacePaint', version: shortVersion(), get: () => PREFS, set: setPrefs, toast: (t) => toast(t),
  open: (url) => new Promise((done) => {
    if (!url.startsWith('forgestudio:')) { window.open(url, '_blank', 'noopener'); done(true); return; }
    const end = (ok: boolean) => { removeEventListener('blur', yes); clearTimeout(t); done(ok); }, yes = () => end(true), t = setTimeout(() => end(false), 2500);
    addEventListener('blur', yes); const a = document.createElement('a'); a.href = url; a.click();
  }),
}));
function buildMenubar(bar: HTMLElement, switcher: HTMLElement) {
  const menus: Record<string, () => MenuItem[]> = {
    File: () => [
      { label: 'New…', key: 'Ctrl N', run: newProjectDialog },
      { label: 'Open…', key: 'Ctrl O', run: openProjectDialog },
      { label: 'Material Lab (make a material)', run: () => openMatLab() },
      { label: 'Material Graph (make a material from nodes)', run: () => void openMaterialGraph() },
      { label: 'Start screen…', run: () => startScreenWindow({ newProject: () => newProjectDialog(), openProject: () => openProjectDialog(), confirmDiscard }) },
      { label: 'Save', key: 'Ctrl S', run: () => (matLabActive() ? void saveMaterialFile() : C.save()), disabled: !M.model && !matLabActive() },
      { label: 'Save as…', key: 'Ctrl Shift S', run: () => (matLabActive() ? void saveMaterialFile(true) : C.saveAs()), disabled: !M.model && !matLabActive() },
      { label: 'Snapshots…', key: 'Ctrl Alt S', run: () => void import('../io/snapshots').then((m) => m.snapshotsDialog()), disabled: !M.model || matLabActive() },
      { label: 'Make this the preview mascot…', run: () => void import('../library/previewmodelsui').then((m) => m.useProjectAsMascot()), disabled: !M.model || matLabActive() },
      { sep: true },
      { label: 'Reload mesh from disk', run: C.reloadMeshNow, disabled: !M.model?.sourcePath },
      { label: 'Import image as a layer…', run: C.importImageDialog, disabled: !M.model },
      { label: 'Import drawing as a decal (.svg, .vforge)…', run: () => { if (S.tool !== 'decal') C.setTool('decal'); void C.importSvgDecal(); }, disabled: !M.model },
      { label: 'Add high poly mesh for baking…', run: addHighPolyDialog, disabled: !M.model },
      { sep: true },
      { label: 'Export textures…', key: 'Ctrl Shift E', run: exportDialog, disabled: !M.model },
      { label: 'Export one map', disabled: !M.model, sub: () => MAPS.map((m) => ({ label: m.label + ' (' + m.suffix.slice(1) + ')', run: () => exportSingle(m.kind) })) },
      { label: 'Export textured glTF', run: () => C.exportGlbNow('gltf'), disabled: !M.model },
      { sep: true },
      { label: 'Open Projects folder', run: () => C.openFolder('projects') },
      { label: 'Open Exports folder', run: () => C.openFolder('exports') },
    ],
    Edit: () => [
      { label: 'Undo ' + (history[H.index - 1]?.label || ''), key: 'Ctrl Z', run: C.undo, disabled: H.index === 0 },
      { label: 'Redo ' + (history[H.index]?.label || ''), key: 'Ctrl Shift Z', run: C.redo, disabled: H.index >= history.length },
      { sep: true },
      { label: 'Fill layer with the brush material', run: C.fillWholeLayer, disabled: activeLayer()?.type !== 'paint' },
      { label: 'Clear paint', run: () => C.clearPaint(), disabled: !activeLayer() },
      { label: 'Duplicate layer', key: 'Ctrl D', run: () => C.duplicateSelected(), disabled: !activeLayer() },
      { label: 'Group into a folder', key: 'Ctrl G', run: () => C.groupSelection(), disabled: !activeLayer() },
      { label: 'Merge layers (or merge down)', key: 'Ctrl E', run: () => C.mergeLayers(), disabled: !activeLayer() },
      { label: 'Ungroup', key: 'Ctrl Shift G', run: () => C.ungroupSelected(), disabled: !activeLayer() },
      { label: 'Rename layer', key: 'F2', run: () => renameActive(), disabled: !activeLayer() },
      { label: 'Delete layer', run: () => C.deleteSelected(), disabled: !activeLayer() },
      { sep: true },
      { label: 'Cut layers', key: 'Ctrl X', run: () => C.cutSelected(), disabled: !activeLayer() },
      { label: 'Copy layers', key: 'Ctrl C', run: () => C.copySelected(), disabled: !activeLayer() },
      { label: 'Paste layers', key: 'Ctrl V', run: () => C.pasteLayersHere(false), disabled: !clipboardInfo() },
      { label: 'Replace all layers with copied', key: 'Ctrl Shift V', run: () => C.pasteLayersHere(true), disabled: !clipboardInfo() },
      { sep: true },
      { label: 'Preferences…', run: () => preferencesDialog() },
    ],
    Mode: () => [
      { label: 'Painting', checked: S.mode === 'paint', run: C.exitBake },
      { label: 'Baking', key: 'Ctrl B', checked: S.mode === 'bake', run: C.enterBake, disabled: !M.model },
    ],
    Extensions: () => extensionItems(),
    Window: () => [
      ...panelList().map((p) => ({ label: p.title, checked: p.open, key: p.inBar ? 'side bar' : '', run: () => (p.open ? closePanel(p.id) : showPanel(p.id)) })),
      { sep: true },
      { label: 'Theme', sub: () => allThemes().map((t) => ({ label: t.name, checked: (PREFS.theme || 'default') === t.id, swatch: themeSwatch(t).panel, run: () => setPrefs({ theme: t.id }) })) },
      { label: 'Workspace', sub: () => [
        ...workspaceNames().map((n) => ({ label: n, checked: currentWorkspace() === n, run: () => applyWorkspace(n) })),
        { sep: true },
        { label: 'New workspace…', run: () => saveWorkspaceAs() },
        { label: 'Manage workspaces…', run: () => manageWorkspaces() },
      ] },
      { label: `Reset ${currentWorkspace()}`, run: () => resetWorkspace() },
    ],
    Viewport: () => [
      { head: '3D view' },
      ...Object.entries(VIEWS).map(([k, v]) => ({ label: v.label, checked: S.disp.view === k, key: k === 'pbr' ? 'M' : '', run: () => C.view(k) })),
      { sep: true },
      ...viewModeItems(),
      { sep: true },
      { label: 'Frame the model', key: 'F', run: () => { frameModel(); frame2D(); } },
      { label: 'Reset camera', run: resetCameraAngle },
      { label: 'Camera presets', disabled: !M.model, sub: cameraMenu },
      { label: 'Wireframe', checked: S.disp.wire, run: () => { S.disp.wire = !S.disp.wire; C.applyDisplay(); } },
      { label: 'Pixel view (crisp texels)', checked: S.disp.pixelView, run: () => { S.disp.pixelView = !S.disp.pixelView; C.applyDisplay(); bus.emit('display'); } },
      { label: 'Texel grid in pixel view', checked: S.disp.pixelGrid, run: () => { S.disp.pixelGrid = !S.disp.pixelGrid; C.applyDisplay(); } },
      { label: 'Link the 2D and 3D cursors', checked: S.disp.cursorLink, run: () => { S.disp.cursorLink = !S.disp.cursorLink; } },
    ],
    Library: () => [
      { label: 'Rescan library', run: C.refreshLibrary },
      { label: 'Open Library folder', run: () => C.openFolder('library') },
      { label: 'Import asset files…', run: pickAssetFiles },
      { label: 'Where to get materials', run: libraryHelp },
    ],
    Help: () => [
      { label: 'Quick search…', key: 'Shift /', icon: 'search', run: () => openPalette('all') },
      { label: 'Quick actions…', key: 'Ctrl Shift P', run: () => openPalette('action') },
      { label: 'Controls and shortcuts', run: shortcutsDialog },
      { label: 'Using the maps in Roblox', run: robloxHelp },
      { label: 'Check for updates…', run: () => void updates().check(true) },
      { label: `About ${BRAND.name}`, run: aboutDialog },
    ],
  };
  bar.innerHTML = '';
  // no name or logo here: the window's own title bar already shows SurfacePaint (it runs as an app), so the menus start at the left
  const nav = h('nav.mb', { 'aria-label': 'Menu' });
  for (const [name, items] of Object.entries(menus)) {
    const b = h('button.mb-btn', { type: 'button', text: name });
    const open = () => { const r = b.getBoundingClientRect(); showMenu(items(), r.left, r.bottom + 2, b); };
    b.addEventListener('click', () => (b.classList.contains('open') ? closeMenus() : open()));
    b.addEventListener('pointerenter', () => { if (document.querySelector('.mb-btn.open') && !b.classList.contains('open')) open(); });
    nav.appendChild(b);
  }
  bar.append(nav, workspaceTabs(), h('div.grow'), h('div.doc-name', { hidden: true }), updates().el, switcher);
  paletteSources(() => menus, (tab) => { try { if (tab) localStorage.setItem('sp.prefs.tab', tab); } catch { /* */ } void preferencesDialog(); });
  const docName = bar.querySelector('.doc-name') as HTMLElement;
  const upd = () => {
    // Material Lab shows its material (file name, or the material's name) instead of the project
    const t = matLabActive() ? matLabTitle() : { name: S.projectName || S.name, dirty: S.dirty };
    // nothing open (the start screen): no document name
    if (!matLabActive() && !M.model) { docName.innerHTML = ''; document.title = `${BRAND.name}`; return; }
    docName.innerHTML = `${esc(t.name)}${t.dirty ? '<span class="dirty" title="Unsaved changes">●</span>' : ''}`; document.title = (t.dirty ? '• ' : '') + t.name + ` – ${BRAND.name}`;
  };
  for (const e of ['project', 'history', 'saved', 'layers']) bus.on(e, upd);
  setInterval(upd, 2000); upd();
}

/** The Tools panel: the suite's (columns, buttons that hold several tools, All Tools), with symmetry, undo and baking under
 *  the tools, and UV Editing's own tools in their place while that is open. */
function buildTools() {
  const TOOL = Object.fromEntries(TOOLS.map((t) => [t.id, t])) as Record<ToolId, (typeof TOOLS)[number]>;
  // the order you gave the old tool strip is kept
  if (!PREFS.toolLayout) try { const o = JSON.parse(localStorage.getItem('sp.tools.order') || 'null') as string[] | null; if (o?.length) setPrefs({ toolLayout: o.map((id) => [id]) }); } catch { /* */ }
  const sym = iconBtn('sym', 'Symmetry (L)', () => C.toggleSymmetry(), 'tool');
  const foot = h('div.tx-foot', {}, sym, iconBtn('undo', 'Undo (Ctrl Z)', () => C.undo(), 'tool'), iconBtn('redo', 'Redo (Ctrl Shift Z)', () => C.redo(), 'tool'), iconBtn('bake', 'Baking mode (Ctrl B)', () => C.enterBake(), 'tool'));
  const upd = () => sym.setAttribute('aria-pressed', String(symActive()));
  bus.on('brush', upd); bus.on('sym', upd); upd();
  const box = new ToolPanel<ToolId>({
    tools: Object.fromEntries(TOOLS.map((t) => [t.id, { name: t.label.split(':')[0], icon: t.icon }])) as Record<ToolId, { name: string; icon: string }>,
    groups: TOOLS.map((t) => [t.id]),
    current: () => S.tool as ToolId, pick: (id) => C.setTool(id), get: () => PREFS, set: (p, quiet) => (quiet ? keepPrefs(p) : setPrefs(p)),
    keys: (id) => TOOL[id].keys, dress: (b, id) => { const t = TOOL[id]; b.setAttribute('aria-label', t.label); attachToolCard(b, id, t.label, t.keys, t.icon); },
    foot: [foot], freeDrag: true,
    menu: (x, y, items) => showMenu(items.map((i) => (!i ? { sep: true } : 'head' in i ? { head: i.head } : { label: i.label, checked: i.check, icon: i.icon, run: i.run })), x, y),
  });
  try { box.el.append(uvToolStrip()); } catch (e) { console.error(e); }
  return box;
}

function snapMenu() {
  const t = (k: 'verts' | 'edges' | 'uv', label: string) => ({ label, checked: S.snap[k], run: () => { S.snap[k] = !S.snap[k]; bus.emit('brush'); } });
  return [
    { label: S.snap.on ? 'Snapping on (Shift+Tab)' : 'Snapping off (Shift+Tab)', checked: S.snap.on, run: () => C.toggleSnap() }, { sep: true },
    t('verts', 'Mesh vertices'), t('edges', 'Wireframe edges'), t('uv', 'UV island borders (2D view)'), { sep: true },
    ...[8, 14, 24].map((px) => ({ label: `Reach: ${px} px`, checked: S.snap.px === px, run: () => { S.snap.px = px; bus.emit('brush'); } })),
  ];
}
let symKey = '';
/** Where a stroke goes when the selected layer doesn't hold strokes itself. */
function strokeGoes(): string {
  const L = activeLayer(); if (!L || S.target === 'mask') return '';
  return L.type === 'fill' ? 'Painting here goes into the mask' : L.type === 'folder' ? 'Folders hold layers: select a layer, or the folder’s mask, to paint' : (L as any).decalLayer ? 'Painting here makes a paint layer on the decal' : '';
}
let goesShown = '';
function buildToolprops(el: HTMLElement) {
  goesShown = strokeGoes();
  el.innerHTML = '';
  if (toolLock.on) { let bar: HTMLElement | null = null; try { bar = uvToolbar(); } catch (e) { console.error(e); } if (bar) { el.append(bar); return; } }
  const B = S.brush;
  if (S.mode === 'bake') {
    el.append(h('span.tp-tool', { html: icon('bake', 15) + '<span>Baking</span>' }), h('span.dim', { text: 'Pick the mesh maps on the left, then Bake selected textures. Orbit and zoom work as usual.' }), h('div.grow'));
  } else {
    const tool = TOOLS.find((t) => t.id === S.tool)!;
    el.appendChild(h('span.tp-tool', { html: icon(tool.icon, 15) + `<span>${tool.label}</span>` }));
    if (S.tool === 'brush' || S.tool === 'eraser' || S.tool === 'path' || S.tool === 'stencil' || S.tool === 'clone' || S.tool === 'smudge' || S.tool === 'particle') {
      el.append(
        slider({ label: 'Size', min: 2, max: 400, step: 1, compact: true, def: S0.brush.size, get: () => B.size, set: (v) => (B.size = v), fmt: (v) => String(v) }),
        slider({ label: 'Flow', min: 0.01, max: 1, compact: true, def: S0.brush.flow, get: () => B.flow, set: (v) => (B.flow = v), fmt: (v) => String(Math.round(v * 100)) }),
        slider({ label: 'Stroke opacity', min: 0.01, max: 1, compact: true, def: S0.brush.opacity, get: () => B.opacity, set: (v) => (B.opacity = v), fmt: (v) => String(Math.round(v * 100)) }),
        slider({ label: 'Spacing', min: 0.03, max: 2, compact: true, def: S0.brush.spacing, get: () => B.spacing, set: (v) => (B.spacing = v), fmt: (v) => String(Math.round(v * 100)) }),
      );
      el.appendChild(brushShapeChip());
      { const where = strokeGoes(); if (where) el.append(h('span.dim.tp-hint', { text: where })); }
    } else if (S.tool === 'gradient') {
      el.append(seg([{ v: 'linear', l: 'Linear' }, { v: 'radial', l: 'Radial' }, { v: 'reflected', l: 'Reflected' }], () => S.grad.shape, (v) => { S.grad.shape = v as any; updateGradient(); bus.emit('layer-props'); }),
        slider({ label: 'Start opacity', min: 0, max: 100, step: 1, compact: true, def: S0.grad.from, get: () => S.grad.from, set: (v) => { S.grad.from = v; updateGradient(); }, fmt: (v) => v + '%' }),
        slider({ label: 'End opacity', min: 0, max: 100, step: 1, compact: true, def: S0.grad.to, get: () => S.grad.to, set: (v) => { S.grad.to = v; updateGradient(); }, fmt: (v) => v + '%' }));
    } else if (S.tool === 'poly') {
      { const sel = h('select.sel.tp-sel', { title: 'What a click fills', 'aria-label': 'Fill selector' }, ...POLY_MODES.map((m) => h('option', { value: m.v, text: m.l, title: m.t, selected: S.poly.mode === m.v ? '' : undefined }))) as HTMLSelectElement;
        sel.addEventListener('change', () => { S.poly.mode = sel.value as any; buildToolprops(el); bus.emit('layer-props'); }); el.append(sel); }
      if (S.poly.mode === 'face') el.append(slider({ label: 'Edge angle', min: 1, max: 90, step: 1, compact: true, def: S0.poly.angle, get: () => S.poly.angle, set: (v) => (S.poly.angle = v), fmt: (v) => v + '°' }));
      const wb = h('button.btn.small' + (S.disp.wire ? '.on' : ''), { type: 'button', 'aria-pressed': String(S.disp.wire), title: 'Show the mesh wireframe in the 3D view and UV lines in the 2D view (W)', html: icon('grid', 14) + '<span>Wireframe</span>' });
      wb.addEventListener('click', () => { C.setWireframe(!S.disp.wire); });
      el.append(wb, h('span.dim.tp-hint', { text: 'Click or drag to fill, in 3D or 2D · Shift erases' }));
    } else if (S.tool === 'decal') {
      el.append(seg([{ v: 'planar', l: 'Planar', icon: 'projPlanar', title: 'Straight projection along the surface normal' }, { v: 'wrap', l: 'Wrap', icon: 'projWrap', title: 'Follows the surface like a sticker' }, { v: 'uv', l: '2D', icon: 'proj2D', title: 'Placed in the UV square (2D view)' }], () => (DEC.sel ? DEC.sel.proj : DEC.def.proj), (v) => C.setDecalProj(v)));
      // the manipulator (like Substance's): surface, move, rotate, scale, its space, mirror, reset, show / hide, settings
      const d3 = !!DEC.sel && DEC.sel.proj !== 'uv';
      if (d3) {
        el.append(h('div.sep'),
          seg([{ v: 'surface', l: 'Surface', icon: 'gzSurface', title: 'Drag the decal over the model: it hugs the surface' }, { v: 'translate', l: 'Move', icon: 'gzMove', title: 'Arrows: move along X, Y or Z, or freely from the middle (Shift: grid steps)' }, { v: 'rotate', l: 'Rotate', icon: 'gzRotate', title: 'Rings: turn around X, Y or Z, or freely (Shift: angle steps)' }, { v: 'scale', l: 'Scale', icon: 'gzScale', title: 'Handles: stretch along X, Y or Z (Z is the projection depth), or all at once (Shift: grid steps)' }], () => GZ.mode, (v) => setGizmoMode(v)),
          h('button.btn.small.ibtn' + (GZ.space === 'world' ? '.on' : ''), { type: 'button', html: icon(GZ.space === 'world' ? 'env' : 'gzLocal', 14) + `<span>${GZ.space === 'world' ? 'World' : 'Local'}</span>`, title: 'Gizmo axes: the decal’s own (local) or the world’s (keeps decals level with the floor or square to the front)', onclick: () => setGizmoSpace(GZ.space === 'world' ? 'local' : 'world') }),
          iconBtn('refresh', 'Reset: lie flat on the surface again, upright, with the picture’s proportions', () => resetDecalTransform()),
          h('button.ib' + (GZ.show ? '' : '.off'), { type: 'button', 'aria-pressed': String(GZ.show), title: GZ.show ? 'Hide the gizmo' : 'Show the gizmo', html: icon(GZ.show ? 'eye' : 'eyeOff', 15), onclick: () => toggleGizmo() }),
          h('button.ib.mini', { type: 'button', title: 'Gizmo settings: what shows, snapping steps, size', 'aria-haspopup': 'dialog', html: icon('chevronDown', 10), onclick: (ev: MouseEvent) => gizmoSettings(ev.currentTarget as HTMLElement) }));
      }
      if (DEC.sel) { const f = (k: 'flipU' | 'flipV', t: string, on: boolean, v: boolean) => { const b = iconBtn(k, t, () => flipDecal(v)); b.setAttribute('aria-pressed', String(on)); return b; };
        el.append(h('div.sep'), f('flipU', 'Flip horizontal (U): turn the picture over left to right, where it is', !!DEC.sel.flipX, false), f('flipV', 'Flip vertical (V): turn the picture over top to bottom, where it is', !!DEC.sel.flipY, true)); }
      el.append(h('span.dim.tp-hint', { text: !DEC.sel ? 'Click the model or the 2D view to place one' : d3 && GZ.mode !== 'surface' ? 'Drag the gizmo’s arrows, rings or handles · Shift snaps · click off the decal to let go' : 'Drag inside to move · corners scale (Shift: free, Alt: from center) · just outside a corner rotates' }));
      if (DEC.sel) el.append(h('button.btn.small.ibtn', { type: 'button', html: icon('bake', 14) + '<span>Bake into layer</span>', onclick: () => C.bakeSelectedDecal() }), h('button.btn.small.ibtn', { type: 'button', html: icon('check', 14) + '<span>Done</span>', onclick: () => C.deselectDecal() }));
    } else if (S.tool === 'cfill') {
      el.append(slider({ label: 'Tolerance', min: 0, max: 100, step: 0.5, compact: true, def: S0.cfill.tol, get: () => S.cfill.tol, set: (v) => (S.cfill.tol = v), fmt: (v) => v + '%' }),
        seg([{ v: 'false', l: 'All' }, { v: 'true', l: 'Connected' }], () => String(S.cfill.contig), (v) => { S.cfill.contig = v === 'true'; bus.emit('layer-props'); }));
    } else if (S.tool === 'hide') {
      el.append(h('span.dim.tp-hint', { text: HIDDEN.size ? `${HIDDEN.size} part${HIDDEN.size === 1 ? '' : 's'} hidden · click parts to hide them` : 'Click parts to hide them from the view' }),
        h('button.btn.small', { type: 'button', text: 'Show all', disabled: !HIDDEN.size, title: 'Alt+H', onclick: () => showAllParts() }),
        h('button.btn.small', { type: 'button', text: 'Invert', onclick: () => invertHidden() }));
    } else if (S.tool === 'geo') {
      const L = activeLayer(); const off = L ? hiddenParts(L).length : 0;
      el.append(h('span.dim.tp-hint', { text: L ? `${L.name}: ${off ? off + ' of ' + setParts().length + ' parts hidden' : 'reaches every part'} · click parts to hide or show it there` : 'Select a layer or folder' }),
        h('button.btn.small', { type: 'button', text: 'Select all', disabled: !L, onclick: () => setAllParts(L, true) }),
        h('button.btn.small', { type: 'button', text: 'Clear all', disabled: !L, onclick: () => setAllParts(L, false) }),
        h('button.btn.small', { type: 'button', text: 'Invert', disabled: !L, onclick: () => invertParts(L) }));
    } else if (S.tool === 'sun') {
      el.append(slider({ label: 'Sun strength', min: 0, max: 4, compact: true, def: S0.disp.light, get: () => S.disp.light, set: (v) => { S.disp.light = v; C.applyDisplay(); } }),
        slider({ label: 'Height', min: -85, max: 89, step: 1, compact: true, def: S0.disp.sunCam ? 30 : S0.disp.sunEl, get: () => (S.disp.sunCam ? S.disp.sunCamEl : S.disp.sunEl), set: (v) => { if (S.disp.sunCam) S.disp.sunCamEl = v; else S.disp.sunEl = v; C.applyDisplay(); }, fmt: (v) => v + '°' }),
        h('button.btn.small' + (S.disp.sunCam ? '.on' : ''), { type: 'button', 'aria-pressed': String(!!S.disp.sunCam), text: 'Follow camera', title: 'The sun keeps its angle to your view while you orbit', onclick: () => { const dir = sunDirection(); S.disp.sunCam = !S.disp.sunCam; setSunDirection(dir); buildToolprops(el); } }),
        h('span.dim.tp-hint', { text: 'Drag the sun gizmo, or click the model · Shift + right-drag from any tool' }));
    } else if (S.tool === 'select') {
      const mode = S.select.mode;
      el.append(seg([{ v: 'rect', l: 'Rect', icon: 'sRect', title: 'Rectangle' }, { v: 'lasso', l: 'Lasso', icon: 'sLasso' }, { v: 'island', l: 'Island', icon: 'uv' }, { v: 'wand', l: 'Wand', icon: 'cfill', title: 'Magic wand' }], () => mode, (v) => { S.select.mode = v as any; bus.emit('tool'); }),
        h('button.btn.small', { type: 'button', text: 'None', disabled: !SEL.on, onclick: () => deselect() }),
        h('button.btn.small', { type: 'button', text: 'Invert', onclick: () => invertSelection() }),
        h('span.dim.tp-hint', { text: 'Shift adds · Ctrl takes away · painting stays inside' }));
    } else el.append(h('span.dim', { text: 'Click the model to pick up its material.' }));
    el.appendChild(h('div.grow'));
    if (S.tool === 'path' && pathEdit.ps) el.append(h('button.btn.small.primary', { type: 'button', text: 'Done (Enter)', onclick: () => finishPath() }), h('div.sep'));
  }
  toolbarRight(el);
}
/** Symmetry and snapping: in the 3D view's bar beside the light, hand and zoom buttons (they stay put whatever the
 *  tool, instead of being pushed along the tool bar by each tool's own settings). */
function symSnapControls(): HTMLElement[] {
    // symmetry: the main switch (L), the planes / radial copies it uses, and ⌄ for offsets, radial settings and display
    const sy = S.sym;
    const master = h('button.tp-symon', { type: 'button', 'aria-pressed': String(sy.on), title: 'Symmetry on / off (L)', 'aria-label': 'Symmetry', html: icon('sym', 15) + '<span>Symmetry</span>' });
    master.addEventListener('click', () => C.toggleSymmetry());
    const sym = h('div.tp-sym' + (sy.on ? '' : '.dimmed'), {}, master,
      ...(['x', 'y', 'z'] as const).map((a) => {
        return h('button.axis.' + a, { type: 'button', 'aria-pressed': String(sy[a]), title: `Symmetry across ${a.toUpperCase()}: what you paint or place next is mirrored to the other side of the model`, text: a.toUpperCase(), onclick: () => C.toggleSym(a) });
      }),
      h('button.axis.r', { type: 'button', 'aria-pressed': String(sy.radial), title: `Radial symmetry: ${sy.rCount} copies around ${sy.rAxis.toUpperCase()} (wheels, gears, buttons)`, text: '✳', onclick: () => C.toggleRadial() }),
      h('button.ib.mini.tp-symmore', { type: 'button', title: 'Symmetry settings: plane offsets, radial axis, copies and angle, display', 'aria-haspopup': 'dialog', html: icon('chevronDown', 10), onclick: (ev: MouseEvent) => openSymPanel(ev.currentTarget as HTMLElement) }));
    // snapping: one magnet for brush, paths, decals and text (Shift+Tab); its menu picks what to snap to
    const mag = h('button.axis.snapbtn', { type: 'button', 'aria-pressed': String(S.snap.on), title: 'Snapping (Shift+Tab): brush starts and line ends, path points and decals land on mesh vertices and wireframe edges, or UV borders in the 2D view. Right-click for options.', html: icon('magnet', 15) });
    mag.addEventListener('click', () => C.toggleSnap());
    mag.addEventListener('contextmenu', (ev) => { ev.preventDefault(); showMenuBeside(snapMenu(), mag); });
    return [sym, h('div.tp-snap', {}, mag, h('button.ib.mini', { type: 'button', title: 'Snapping options', html: icon('chevronDown', 10), onclick: (ev: MouseEvent) => showMenuBeside(snapMenu(), ev.currentTarget as HTMLElement) }))];
}
function toolbarRight(el: HTMLElement) {
  // right side: view mode + camera
  const vm = VIEW_MODES.find((m) => m.v === S.disp.viewMode)!;
  const vmBtn = h('button.tp-dd', { type: 'button', title: 'View mode (F1–F4)', html: icon(vm.icon, 16) + icon('chevronDown', 12) });
  vmBtn.addEventListener('click', () => showMenuBeside(viewModeItems(), vmBtn));
  const modes = h('div.tp-modes', { role: 'group', 'aria-label': 'Mode' },
    h('button.tp-mode', { type: 'button', title: 'Painting mode', 'aria-pressed': String(S.mode === 'paint'), html: icon('brush', 16), onclick: () => C.exitBake() }),
    h('button.tp-mode', { type: 'button', title: M.model ? 'Baking mode: bake mesh maps (Ctrl+B)' : 'Baking mode (open a model first)', 'aria-pressed': String(S.mode === 'bake'), disabled: !M.model, html: icon('bake', 16), onclick: () => C.enterBake() }));
  const camBtn = h('button.tp-dd', { type: 'button', title: 'Camera presets: saved views of the model (kept in the project)', 'aria-haspopup': 'menu', html: icon('camera', 16) + icon('chevronDown', 12) });
  camBtn.addEventListener('click', () => showMenuBeside(cameraMenu(), camBtn));
  el.append(modes, vmBtn, iconBtn('frame', 'Frame the model (F)', () => { frameModel(); frame2D(); }), camBtn, iconBtn('export', 'Export textures (Ctrl Shift E)', () => exportDialog()));
}

// ---------------------------------------------------------------- viewport header bars (one per view)
/** The brush shape in the top bar: always visible; click for a picker with every alpha (and the round default). */
function brushShapeChip() {
  const B = S.brush;
  const chip = h('button.tp-alpha', { type: 'button', title: 'Brush shape: ' + (B.alpha ? B.alpha.name : 'Round') + ' (click to change)', 'aria-haspopup': 'true' },
    B.alpha ? h('img', { src: displayUrl(B.alpha.url), alt: '' }) : h('span.tp-round'), h('span.tp-an', { text: B.alpha ? B.alpha.name : 'Round' }), h('span.tp-caret', { html: icon('chevronDown', 12) }));
  chip.addEventListener('click', (e) => { e.stopPropagation(); openAlphaPicker(chip); });
  return B.alpha?.proc ? h('span.tp-alphawrap', {}, chip, procGear('tp')) : chip;
}
let alphaPop: HTMLElement | null = null;
function closeAlphaPicker() { alphaPop?.remove(); alphaPop = null; document.removeEventListener('pointerdown', outsideAlpha, true); }
function outsideAlpha(e: Event) { if (alphaPop && !alphaPop.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.tp-alpha')) closeAlphaPicker(); }
function openAlphaPicker(anchor: HTMLElement) {
  if (alphaPop) { closeAlphaPicker(); return; }
  const cur = S.brush.alpha?.id || null;
  const pick = (a: any) => { closeAlphaPicker(); C.setBrushAlpha(a, 'alpha'); };
  const item = (id: string | null, name: string, thumb: HTMLElement, a: any) => {
    const b = h('button.ap-it' + (id === cur ? '.on' : ''), { type: 'button', title: name }, thumb, h('span', { text: name }));
    b.addEventListener('click', () => pick(a)); return b;
  };
  const alphas = library.index?.alphas || [];
  const search = h('input.ap-q', { type: 'search', placeholder: 'Search alphas', 'aria-label': 'Search alphas' }) as HTMLInputElement;
  const grid = h('div.ap-list', {});
  // categories, like Substance's alpha shelf: built-in alphas by name, imported ones last
  const CATS = ['Basic shapes', 'Grunge and wear', 'Hard surface', 'Height stamps', 'Nature and symbols', 'Imported', 'Other'];
  const BY_NAME: Record<string, string> = {
    'square hard': 'Basic shapes', 'soft cloud': 'Basic shapes', star: 'Nature and symbols',
    splatter: 'Grunge and wear', 'spray speckle': 'Grunge and wear', scratches: 'Grunge and wear', 'rust blotch': 'Grunge and wear', 'grunge spots': 'Grunge and wear',
    'drip streak': 'Grunge and wear', cracks: 'Grunge and wear', 'bullet hole': 'Grunge and wear', fingerprint: 'Grunge and wear',
    'phillips screw': 'Hard surface', rivet: 'Hard surface', 'hex bolt': 'Hard surface', 'honeycomb grille': 'Hard surface', 'chevron tread': 'Hard surface', crosshatch: 'Hard surface', 'stitch dash': 'Hard surface',
    'paw print': 'Nature and symbols', heart: 'Nature and symbols', snowflake: 'Nature and symbols', flame: 'Nature and symbols', 'lightning bolt': 'Nature and symbols', leaf: 'Nature and symbols',
  };
  const PROC_CAT: Record<string, string> = { shape: 'Basic shapes', noise: 'Grunge and wear', scratch: 'Grunge and wear', stamp: 'Height stamps' };
  const catOf = (a: any) => BY_NAME[a.name.toLowerCase()] || (/custom imports/i.test(a.path || '') ? 'Imported' : 'Other');
  const fill = () => {
    const q = search.value.trim().toLowerCase(); grid.innerHTML = '';
    const groups = new Map<string, HTMLElement[]>(CATS.map((c) => [c, []]));
    if (!q || 'round default basic'.includes(q)) groups.get('Basic shapes')!.push(item(null, 'Round (default)', h('span.ap-round'), null));
    for (const a of alphas) { const c = catOf(a); if (!q || (a.name + ' ' + c).toLowerCase().includes(q)) groups.get(c)!.push(item(a.id, a.name, h('img', { src: api.libUrl(a.path), alt: '', loading: 'lazy' }), a)); }
    // procedural brushes and height stamps (settings behind the orange gear once picked)
    for (const d of PROC_DEFS) { const c = PROC_CAT[d.kind] || 'Other'; if (!q || (d.name + ' procedural ' + c + ' ' + (d.kind === 'stamp' ? 'stamp height' : d.kind)).toLowerCase().includes(q)) {
      const b = h('button.ap-it.proc' + (S.brush.alpha?.proc?.type === d.type ? '.on' : ''), { type: 'button', title: `${d.name} (${d.kind === 'stamp' ? 'height stamp' : 'procedural'})\n${d.help}` }, badged(h('img', { src: procTypeThumb(d.type), alt: '' }), 'proc', { size: 'small' }), h('span', { text: d.name }));
      b.addEventListener('click', () => { closeAlphaPicker(); C.setProcBrush(newProc(d.type), { fresh: true }); }); groups.get(c)!.push(b);
    } }
    for (const [c, items] of groups) if (items.length) grid.append(h('div.ap-cat', { text: c }), h('div.ap-grid', {}, ...items));
    if (!grid.children.length) grid.append(h('div.dim.ap-none', { text: 'No brush shape matches.' }));
  };
  search.addEventListener('input', fill); search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closeAlphaPicker(); });
  fill();
  alphaPop = h('div.alpha-pop', { role: 'dialog', 'aria-label': 'Brush shape' }, h('div.ap-head', {}, h('b', { text: 'Brush shape' }), search), grid,
    alphas.length ? null : h('div.dim', { text: 'Put grayscale brush shapes in Library\\Custom Imports\\Alphas.' }));
  document.body.appendChild(alphaPop);
  const r = anchor.getBoundingClientRect();
  alphaPop.style.left = Math.max(6, Math.min(innerWidth - alphaPop.offsetWidth - 6, r.left)) + 'px'; alphaPop.style.top = r.bottom + 4 + 'px';
  setTimeout(() => search.focus(), 0);
  document.addEventListener('pointerdown', outsideAlpha, true);
}
let snapShown: boolean | null = null;
function buildVpBars(el: HTMLElement) {
  el.innerHTML = ''; snapShown = S.snap.on;
  const mk = (which: '3d' | '2d') => {
    const keys = Object.keys(VIEWS).filter((k) => which === '3d' || k !== 'pbr');
    const sel = h('select.sel.vp-view', { 'aria-label': which.toUpperCase() + ' view channel', title: which === '3d' ? 'What the 3D view shows (M material, C next channel)' : 'Channel shown in the 2D texture view' },
      ...keys.map((k) => h('option', { value: k, text: VIEWS[k].label }))) as HTMLSelectElement;
    sel.value = which === '3d' ? S.disp.view : S.disp.view2d;
    sel.addEventListener('change', () => C.view(sel.value, which));
    return h('div.vp-bar.' + (which === '3d' ? 'v3' : 'v2'), {}, h('span.vp-tag', { text: which === '3d' ? '3D' : '2D' }), sel,
      which === '2d' ? iconBtn('frame', 'Frame the texture and straighten it (Alt + drag turns the 2D view)', () => frame2D(), 'mini') : iconBtn('frame', 'Frame the model', () => frameModel(), 'mini'),
      which === '2d' ? uvCheckSelect() : '', which === '2d' ? pixelBtn() : '', which === '2d' ? bg2DButton(() => { try { return uvBgMenuItems(); } catch { return []; } }) : '', which === '2d' ? uvEditBtn() : '',
      which === '3d' ? glowBtn() : '', which === '3d' ? robloxBtn() : '', which === '3d' ? texPrevBtn() : '', ...navBtns(), ...(which === '3d' && S.mode === 'paint' ? [h('span.vp-sep'), ...symSnapControls()] : []));
  };
  el.append(mk('3d'), mk('2d'), dropHints());
  if (S.tool === 'path' && S.mode === 'paint' && M.model) el.append(pathBar());
  placeVpBars(el); refreshUVCheck();
}
/** Pixel view: crisp texels in both views and a texel grid in the 2D view when zoomed in (for pixel art). */
function pixelBtn() {
  const b = h('button.btn.small.vp-px' + (S.disp.pixelView ? '.on' : ''), { type: 'button', 'aria-pressed': String(S.disp.pixelView), title: 'Pixel view: crisp texels in both views, and the texel grid in the 2D view once you zoom in (View menu: grid on/off)', html: icon('grid', 14) + '<span>Pixels</span>' });
  b.addEventListener('click', () => { S.disp.pixelView = !S.disp.pixelView; C.applyDisplay(); bus.emit('display'); });
  return b;
}
/** The UV editor's button (the editor is a separate module: if it fails to load, the bar goes on without it). */
function uvEditBtn(): HTMLElement | string { try { return uvEditButton(); } catch (e) { console.error(e); return ''; } }
/** The 2D view's UV check overlay (seams, stretch, texel density, overlaps). */
function uvCheckSelect() {
  const sel = h('select.sel.vp-view.uvc-sel', { 'aria-label': 'UV check', title: 'Check the UVs: seams, stretch, texel density or overlapping islands' },
    ...UV_CHECKS.map((o) => h('option', { value: o.v, text: o.l, title: o.title }))) as HTMLSelectElement;
  sel.value = uvCheck(); sel.addEventListener('change', () => setUVCheck(sel.value as UVCheck));
  const off = bus.on('uvcheck', () => { if (!sel.isConnected) { off(); return; } sel.value = uvCheck(); });
  return sel;
}
/** What dropping things on the model does (like Substance's hint box in the view's corner). */
function dropHints() {
  const row = (k: string, v: string) => h('div.dh-row', {}, h('span.dh-k', { text: k }), h('span.dh-v', { text: v }));
  return h('div.vp-drophint', { 'aria-hidden': 'true' },
    row('Drag & Drop', 'Material on the mesh'), row('Ctrl+Drag & Drop', 'Material on one part'), row('Drag & Drop a picture', 'Decal or one channel'));
}
/** Hand and Zoom: shown with the decal and path tools so you can move around without dropping what you edit. */
function navBtns(): HTMLElement[] {
  if (!['decal', 'path'].includes(S.tool) || S.mode === 'bake') return [];
  const mk = (m: 'hand' | 'zoom', title: string) => { const b = iconBtn(m, title, () => setNav(m), 'mini'); b.setAttribute('aria-pressed', String(navMode() === m)); return b; };
  return [h('span.vp-sep'), mk('hand', 'Hand: drag to pan the view (or hold Space)'), mk('zoom', 'Zoom: drag up to zoom in, down to zoom out')];
}
/** Channel solo: one dot per channel; click to see only that channel, again for the material. */
function soloDots() {
  return h('span.solo-dots', {}, ...CH.map((c) => h('button.solo-dot' + (S.disp.view === c ? '.on' : ''), { type: 'button', title: `Solo ${CH_LABEL[c]}${S.disp.view === c ? ' (click again for the material)' : ''}`, style: { '--dc': CH_DOT[c] } as any, onclick: () => C.view(S.disp.view === c ? 'pbr' : c, '3d') })));
}
/** Preview like Roblox (approximate lighting), on and off in one click to compare. */
function robloxBtn() {
  const on = !!(S.disp as any).roblox;
  const b = iconBtn('env', on ? 'Previewing like Roblox: click to go back to your own lighting' : 'Preview like Roblox (approximate Future lighting; time of day in the Display panel)', () => C.setRobloxLook(!on), 'mini');
  b.setAttribute('aria-pressed', String(on)); return b;
}
/** Export-size preview: the 3D view shows the maps as they look at 1024, 512 or 256 (Roblox may shrink textures in
 *  game when many are on screen), to catch text and detail that blurs before uploading. */
function texPrevBtn() {
  const cur = (S.disp as any).texPrev || 0;
  const lab = (v: number) => (v >= 1024 ? v / 1024 + 'K' : String(v));
  const b = h('button.ib.mini.texprev' + (cur ? '.on' : ''), { type: 'button', text: cur ? lab(cur) : 'Full', title: cur ? `Showing the maps at ${cur} × ${cur}: click to change or turn off` : 'Preview at export size: see the maps as Roblox shows them at 1024, 512 or 256 (catches blurry text and detail)' });
  b.setAttribute('aria-pressed', String(!!cur));
  b.addEventListener('click', () => {
    const set = (v: number) => { (S.disp as any).texPrev = v; requestRender(); bus.emit('nav'); if (v && v >= RES) toast(`The textures are ${RES} × ${RES}: at ${v} they already look the same. Try a smaller size.`); };
    showMenuBeside([{ head: 'Preview at texture size' }, { label: `Full (${RES})`, checked: !cur, run: () => set(0) }, ...[1024, 512, 256].map((v) => ({ label: `${v} × ${v}${v === 1024 ? ' (Roblox’s usual most)' : v === 256 ? ' (shrunk in game)' : ''}`, checked: cur === v, run: () => set(v) }))], b);
  });
  return b;
}
function glowBtn() {
  const b = iconBtn('sun', 'Emissive glow in the viewport (preview only, Roblox draws its own)', () => { S.disp.bloom = !S.disp.bloom; if (S.disp.bloom && !S.disp.bloomStrength) S.disp.bloomStrength = 0.45; C.applyDisplay(); b.setAttribute('aria-pressed', String(S.disp.bloom)); bus.emit('display-panel'); }, 'mini');
  b.setAttribute('aria-pressed', String(S.disp.bloom)); return b;
}
function placeVpBars(el: HTMLElement) {
  const vp = el.parentElement; if (!vp) return;
  const base = vp.getBoundingClientRect(); const { r3, r2 } = viewRects();
  // the channel bar at the top center of each view (like Substance), the drop hints in the 3D view's corner
  const put = (bar: HTMLElement | null, r: DOMRect | null) => { if (!bar) return; bar.hidden = !r; if (r) { bar.style.left = Math.max(r.left - base.left + 6, r.left - base.left + r.width / 2 - bar.offsetWidth / 2) + 'px'; bar.style.top = r.top - base.top + 6 + 'px'; } };
  put(el.querySelector('.v3'), r3); put(el.querySelector('.v2'), r2); placeUVLegend();
  const chip = vp.querySelector('.vp-hidechip') as HTMLElement | null;
  if (chip && !chip.hidden && r3) { chip.style.left = r3.left - base.left + 10 + 'px'; chip.style.top = r3.top - base.top + 40 + 'px'; }
  const sc = vp.querySelector('.vp-selchip') as HTMLElement | null; const sr = r2 || r3;
  if (sc && !sc.hidden && sr) { sc.style.position = 'absolute'; sc.style.zIndex = '6'; sc.style.left = sr.left - base.left + 10 + 'px'; sc.style.top = sr.top - base.top + 40 + 'px'; }
  // the Path tool's list (Substance's Paths): the 3D view's top left corner, under the hidden-parts chip when it shows
  const pl = el.querySelector('.vp-pathlist') as HTMLElement | null;
  if (pl && r3) {
    const below = chip && !chip.hidden ? chip.getBoundingClientRect().bottom - base.top + 6 : r3.top - base.top + 40;
    pl.style.left = r3.left - base.left + 10 + 'px'; pl.style.top = below + 'px'; pl.style.maxHeight = Math.max(80, r3.bottom - base.top - below - 60) + 'px';
  } else if (pl) pl.hidden = true;
  const hint = el.querySelector('.vp-drophint') as HTMLElement | null;
  if (hint) { hint.hidden = !r3 || S.mode === 'bake'; if (r3) { hint.style.left = r3.left - base.left + 8 + 'px'; hint.style.top = r3.bottom - base.top - hint.offsetHeight - 30 + 'px'; } }
  let div = el.querySelector('.vp-div') as HTMLElement | null;
  if (r3 && r2) { if (!div) { div = h('div.vp-div'); el.appendChild(div); } div.style.left = Math.min(r3.right, r2.right) - base.left + 'px'; }
  else div?.remove();
}

// ---------------------------------------------------------------- far-right icon bar

function renderHint(el: HTMLElement) {
  const hints: Record<ToolId, string> = {
    select: 'Drag a rectangle or lasso (2D view: in the UVs; 3D: the faces inside), or click an island / a color · Shift adds, Ctrl takes away · painting stays inside',
    cfill: 'Click a color on the model or the 2D view: every texel close to it takes the material · Shift+click erases',
    hide: 'Click a part to hide it · Shift+click: only this part · Alt+H shows every part',
    gradient: 'Drag across the model or the 2D view · drag the handles to adjust · Enter applies, Esc drops · Shift snaps the angle · Ctrl erases',
    brush: 'Left drag paints · Shift+drag draws a straight line (15° steps, Ctrl: any angle) · Shift+click: line from the last stroke · Right drag or Alt+left orbits · [ ] size',
    eraser: 'Left drag erases · Right drag or Alt+left orbits · Middle drag pans',
    path: 'Click to add points · drag a point to move it · Alt+click a point: curve or corner · Ctrl+A: transform box (scale, turn, move all points) · Enter finishes · Esc clears',
    poly: 'Click a face to fill it · Shift-click erases · Right drag orbits',
    picker: 'Click the model to pick up its material',
    stencil: 'Left drag paints the projected image · hold S: left drag moves it, right drag scales, middle drag turns it · the image stays put while you orbit',
    clone: 'Ctrl+click sets where to copy from · then paint to copy it here · Right drag orbits',
    smudge: 'Left drag smears the paint of the selected layer · Right drag orbits',
    particle: 'Left drag lets particles loose: they run, fall or splatter over the model with the brush material',
    geo: 'Hover the model to see each mesh part · click a part to hide or show the selected layer there · Shift+click keeps only that part',
    sun: 'Drag the sun gizmo over the dome · click the model to light that spot · Shift+right drag swings the sun (any tool) · Ctrl+Shift+right drag turns the environment',
    decal: 'Click the model (or the 2D view) to place a decal · drag inside to move, a corner or side to scale, just outside a corner to rotate · Shift: free scale, 15° steps · Alt: from the center · Del removes · Esc lets go',
  };
  el.textContent = S.mode === 'bake' ? 'Right drag orbits · Middle drag pans · wheel zooms' : toolLock.on ? 'UV Editing: Q select (drag moves, corners scale, outside a corner turns) · S seams · B relax · click the model to select · Right drag orbits · Enter applies' : hints[S.tool];
}

const countLayers = () => { let n = 0; const rec = (l: Layer[]) => { for (const x of l) { n++; if (x.type === 'folder') rec(x.children); } }; rec(S.layers); return n; };
const fmtMB = (b: number) => (b >= 1024 ** 3 ? (b / 1024 ** 3).toFixed(1) + ' GB' : Math.round(b / 1024 ** 2) + ' MB');
declare const __APP_VERSION__: string;
declare const __APP_BUILT__: string;
/** "0.2.0 · built 6 Dec 2026, 10:05" (the build time tells two builds of one version apart). */
export function versionText() {
  const v = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
  const d = new Date(typeof __APP_BUILT__ === 'string' ? __APP_BUILT__ : NaN);
  const when = isNaN(+d) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `${v}${when ? ` · built ${when}` : ''}`;
}
const shortVersion = () => (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev');

// The status bar (like VectorForge's): right-click it to choose what it shows. Each item has a side, a label for the
// menu and a function that draws it (or nothing, when there is nothing to say). The choice is kept in PREFS.statusItems.
type StatusItem = 'tool' | 'triangles' | 'texset' | 'layers' | 'layer' | 'saved' | 'undo' | 'parts' | 'view' | 'gpu' | 'library' | 'server' | 'version';
const TOOL_LABEL = (id: string) => TOOLS.find((t) => t.id === id)?.label.split(':')[0] || id;
const STATUS: { id: StatusItem; label: string; side: 'left' | 'right'; draw: () => HTMLElement | string }[] = [
  { id: 'tool', label: 'Active tool', side: 'left', draw: () => h('span', { html: `Tool <b>${esc(TOOL_LABEL(S.tool))}</b>`, title: 'The tool in use' }) },
  { id: 'triangles', label: 'Triangle count', side: 'left', draw: () => { const md = M.model; return h('span', { html: md ? `<b>${(md.pos.length / 9).toLocaleString()}</b> triangles` : 'No mesh' }); } },
  { id: 'texset', label: 'Texture set and size', side: 'left', draw: () => { const md = M.model; return h('span', { html: `<b>${RES}²</b> texture set` + (md && TS.sets.length > 1 && TS.sets[TS.cur] ? ` <b>${esc(TS.sets[TS.cur].name)}</b>` : '') }); } },
  { id: 'layers', label: 'Layer count', side: 'left', draw: () => (M.model ? h('span', { html: `<b>${countLayers()}</b> layer${countLayers() === 1 ? '' : 's'}` }) : '') },
  { id: 'layer', label: 'Current layer', side: 'left', draw: () => { const L = activeLayer(); return L ? h('span', { html: `Layer <b>${esc(L.name)}</b>${S.target === 'mask' ? ' · mask' : ''}` }) : ''; } },
  { id: 'saved', label: 'Save state', side: 'left', draw: () => {
    const at = autosaveTime();
    return S.dirty ? h('span.st-save.dirty', { html: icon('dot', 10) + `<b>Unsaved changes</b>${at ? ' · autosaved ' + fmtAgo(at) : ''}`, title: 'Ctrl+S saves the project' })
      : S.lastSaved ? h('span.st-save.saved', { html: icon('dot', 10) + 'Saved ' + fmtAgo(S.lastSaved) }) : ''; } },
  { id: 'undo', label: 'Undo steps', side: 'left', draw: () => h('span', { html: `Undo <b>${H.index}</b> · Redo <b>${history.length - H.index}</b>`, title: 'Steps you can undo and redo' }) },
  { id: 'parts', label: 'Hidden parts', side: 'left', draw: () => (HIDDEN.size ? h('span', { html: `<b>${HIDDEN.size}</b> part${HIDDEN.size === 1 ? '' : 's'} hidden`, title: 'Alt+H shows all parts' }) : '') },
  { id: 'view', label: 'View layout', side: 'left', draw: () => h('span', { html: `View <b>${{ '3d': '3D', '2d': '2D', split: '2D / 3D' }[S.disp.viewMode as '3d'] ?? ''}</b>` }) },
  { id: 'gpu', label: 'GPU memory', side: 'right', draw: () => h('span.st-gpu', { html: `GPU <b>${fmtMB(GPU.bytes)}</b>`, title: 'Video memory used by layers, channels, undo history and caches (an estimate)' }) },
  { id: 'library', label: 'Library size', side: 'right', draw: () => (library.index ? h('span', { text: `${library.index.materials.length} materials in library` }) : '') },
  { id: 'server', label: 'Server connection', side: 'right', draw: () => h('span.srv' + (isOnline() ? '.ok' : '.bad'), { html: icon('dot', 10) + (isOnline() ? 'Server' : 'Server offline'), title: isOnline() ? 'Connected to the local server' : 'Start start.bat to reconnect' }) },
  { id: 'version', label: 'Version', side: 'right', draw: () => h('span.st-ver', { html: `${esc(BRAND.name)} <b>${esc(shortVersion())}</b>`, title: `${BRAND.name} ${versionText()}` }) },
];
/** What the bar shows when nothing was chosen (the old bar, plus the version). */
const STATUS_DEFAULT: StatusItem[] = ['triangles', 'texset', 'layers', 'layer', 'saved', 'gpu', 'library', 'server', 'version'];
const statusShown = () => new Set<StatusItem>((PREFS.statusItems as StatusItem[] | undefined) ?? STATUS_DEFAULT);

function buildStatus(el: HTMLElement) {
  const upd = () => {
    const on = statusShown(); const draw = (side: 'left' | 'right') => STATUS.filter((i) => i.side === side && on.has(i.id)).map((i) => { const n = i.draw(); if (n instanceof HTMLElement) n.dataset.st = i.id; return n; });
    el.replaceChildren(...draw('left'), h('span.grow'), ...draw('right'));
  };
  /** One slow blink on an item (hovering its entry in the menu), so you can see where it sits. */
  const blink = (id: StatusItem, on: boolean) => {
    const n = el.querySelector<HTMLElement>(`[data-st="${id}"]`); if (!n) return;
    n.classList.remove('st-blink'); if (!on) return; void n.offsetWidth; n.classList.add('st-blink');
    n.addEventListener('animationend', () => n.classList.remove('st-blink'), { once: true });
  };
  const setShown = (next: StatusItem[] | undefined) => { setPrefs({ statusItems: next }); upd(); };
  // the menu opens again where it was after each choice, so several items can be switched in a row
  const menu = (x: number, y: number) => {
    const on = statusShown();
    const mk = (side: 'left' | 'right'): MenuItem[] => STATUS.filter((i) => i.side === side).map((i) => ({ label: i.label, checked: on.has(i.id), hover: (o: boolean) => blink(i.id, o),
      run: () => { const cur = statusShown(); if (cur.has(i.id)) cur.delete(i.id); else cur.add(i.id); setShown(STATUS.map((s) => s.id).filter((k) => cur.has(k))); menu(x, y); } }));
    showMenu([{ head: 'Show in the status bar' }, ...mk('left'), { sep: true }, ...mk('right'), { sep: true },
      { label: 'Show all', run: () => { setShown(STATUS.map((s) => s.id)); menu(x, y); } },
      { label: 'Reset', run: () => { setShown(undefined); menu(x, y); } }], x, y);
  };
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(e.clientX, e.clientY); });
  for (const e of ['project', 'layers', 'history', 'saved', 'library', 'autosaved', 'server', 'layer-props', 'texset-switch', 'tool', 'prefs', 'parts', 'mode']) bus.on(e, upd);
  setInterval(upd, 5000); upd();
}

// ---------------------------------------------------------------- drag and drop onto the viewport
function setupDrops(vp: HTMLElement, zone: HTMLElement) {
  let depth = 0;
  // an asset from the shelf needs no banner: the texture set under the cursor shows as a wireframe (that is where it
  // lands, and that set is the one being painted afterwards); with Ctrl, the part under the cursor lights up instead
  const isAsset = (e: DragEvent) => (e.dataTransfer?.types || []).includes(ASSET_MIME);
  const endHints = () => { hideDropPart(); wireSet(-1); setNotice(null); };
  vp.addEventListener('dragenter', (e) => {
    const t = e.dataTransfer?.types || [];
    if (!t.includes(ASSET_MIME) && !t.includes('Files')) return;
    depth++; e.preventDefault();
    if (t.includes('Files') && !t.includes(ASSET_MIME)) { zone.hidden = false; zone.textContent = S.mode === 'bake' ? 'Drop a high poly mesh to bake its detail onto this model' : `Drop a mesh (FBX, OBJ, GLB, or a glTF with its files), a ${BRAND.name} project or a picture`; }
  });
  let lastHint = 0;
  vp.addEventListener('dragover', (e) => {
    const t = e.dataTransfer?.types || [];
    if (!t.includes(ASSET_MIME) && !t.includes('Files')) return;
    e.preventDefault();
    if (!isAsset(e) || performance.now() - lastHint < 60) return;
    lastHint = performance.now();
    if (!M.model) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl) { wireSet(-1); const hex = showDropPart(e.clientX, e.clientY); setNotice(hex ? 'Release to apply it only to the highlighted part' : 'Ctrl: point at a part of the model to apply it only there'); return; }
    hideDropPart();
    const i = TS.sets.length > 1 ? setAtScreen(e.clientX, e.clientY) : -1;
    wireSet(i);
    setNotice(TS.sets.length > 1 ? (i >= 0 ? `Drops into texture set “${TS.sets[i].name}”` : 'Point at the texture set to drop it into') : null);
  });
  vp.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) { zone.hidden = true; endHints(); } });
  vp.addEventListener('drop', async (e) => {
    e.preventDefault(); depth = 0; zone.hidden = true; endHints();
    const id = e.dataTransfer?.getData(ASSET_MIME);
    if (id) {
      const a: any = findAsset(id); if (!a) return;
      // Ctrl + drop: only on the part (ID color) under the cursor, like Substance Painter
      if ((e.ctrlKey || e.metaKey) && (id.startsWith('smart:') || id.startsWith('mat:'))) { C.addMaterialOnId(id.startsWith('smart:') ? 'smart' : 'mat', a, e.clientX, e.clientY); return; }
      // the texture set under the cursor gets it (and becomes the one being painted)
      if (M.model && TS.sets.length > 1 && /^(smart|mat|smask|gen|filt):/.test(id)) {
        const i = setAtScreen(e.clientX, e.clientY);
        if (i >= 0 && i !== TS.cur) { switchSet(i); setNotice(`Now painting “${TS.sets[i].name}”`, 1800); }
      }
      // parts hidden (Hide parts, Y): the material goes on the shown parts only (Ctrl + drop above still picks one part)
      const shownOnly = () => { if (!HIDDEN.size) return; const off = onlyShownParts(activeLayer()); if (off.length) toast(`Applied to the shown parts only: ${off.join(', ')} ${off.length === 1 ? 'is' : 'are'} left out by its geometry mask.`, 'ok', undefined, 6000); };
      if (id.startsWith('smart:')) { await C.addSmart(a); shownOnly(); return; }
      if (id.startsWith('smask:')) { C.applySmartMask(a.doc); return; }
      if (id.startsWith('gen:')) { C.addGeneratorAsset(activeLayer(), a); return; }
      if (id.startsWith('filt:')) { C.addFilterAsset(activeLayer(), a); return; }
      if (id.startsWith('brush:')) { C.applyBrushPreset(a.doc); return; }
      if (id.startsWith('mat:')) { if (!raycastAt(e.clientX, e.clientY) && !M.model) return; C.addMaterialLayer(a); shownOnly(); }
      else if (id.startsWith('hdri:')) C.setEnv(a);
      // a picture (decal or alpha): ask what it is for, like Substance's channel choice on drop
      else if (id.startsWith('decal') || id.startsWith('alpha')) dropUseMenu({ url: api.libUrl(a.path), rel: a.path, name: a.name }, e.clientX, e.clientY, id.startsWith('alpha') ? a : null);
      else C.setBrushAlpha(a, 'alpha');
      return;
    }
    const files = [...(e.dataTransfer?.files || [])]; if (!files.length) return;
    // shareable asset files (smart materials, materials, masks, presets): into the Library
    const shared = files.filter((f) => isAssetFileName(f.name));
    if (shared.length) { await importAssetFiles(shared); return; }
    // an image file from Explorer: the same choice (it is kept inside the project)
    // an SVG: a vector decal where it was dropped (its colors stay swappable)
    const svgf = files.find(isDrawingFile);
    if (svgf && !M.model) { toast('Open a model first, then drop the drawing on it.'); return; }
    if (svgf && M.model) { void C.dropSvgDecal(svgf, e.clientX, e.clientY); return; }
    const pic = files.find((f) => /^image\//.test(f.type) || /\.(png|jpe?g|webp|bmp|tga|gif)$/i.test(f.name));
    if (pic && !files.some((f) => MESH_EXT.includes(f.name.split('.').pop()!.toLowerCase()) || /\.(sfp|zip)$/i.test(f.name))) {
      if (!M.model) { toast('Open a model first, then drop the picture on it.'); return; }
      const key = randKey(); embedBlobs.set(key, pic);
      dropUseMenu({ url: URL.createObjectURL(pic), embedKey: key, name: pic.name.replace(/\.[^.]+$/, ''), useAlpha: !/\.jpe?g$/i.test(pic.name) }, e.clientX, e.clientY, null);
      return;
    }
    const proj = files.find((f) => /\.(sfp|zip)$/i.test(f.name));
    try {
      if (proj && /\.zip$/i.test(proj.name) && await readAssetFile(proj)) { await importAssetFiles([proj]); return; }
      if (proj) { await openProjectBlob(proj, null); toast('Opened ' + proj.name); }
      else if (files.some((f) => MESH_EXT.includes(f.name.split('.').pop()!.toLowerCase()))) {
        // in baking mode a dropped mesh is a high poly to bake from (not a new project)
        if (S.mode === 'bake') { const md = await meshFromFiles(files); const name = md.name || files[0].name; addHighPoly(md, name, null); toast(`Added ${name} as a high poly: ${(md.pos.length / 9).toLocaleString()} triangles. Bake to take its detail.`, 'ok', undefined, 6000); return; }
        const md = await openMeshFiles(files); toast(`Opened ${md.name}. To get live reload, open it by path with File › New.`);
      } else toast('Drop a .fbx, .obj, .glb or .gltf mesh (with its .bin and textures) or a .sfp project', 'bad');
    } catch (err: any) { toast('Could not open the files: ' + err.message, 'bad'); }
  });
}

/** The "what is this picture for?" menu after dropping one on the model. */
function dropUseMenu(img: { url: string; rel?: string; name: string; embedKey?: string; useAlpha?: boolean }, x: number, y: number, alpha: any) {
  const as = (use: C.DropUse) => () => C.dropPictureAs(img, use, x, y);
  showMenu([
    { label: 'Use ' + img.name + ' as…', disabled: true, run: () => {} },
    { label: 'Decal (its shape and colors)', icon: 'decal', run: as('decal') },
    { sep: true },
    { label: 'Base color', run: as('color') },
    { label: 'Height', run: as('height') },
    { label: 'Roughness', run: as('rough') },
    { label: 'Metallic', run: as('metal') },
    { label: 'Normal', run: as('normal') },
    { label: 'Emissive', run: as('emis') },
    ...(alpha ? [{ sep: true }, { label: 'Brush alpha', icon: 'alpha', run: () => C.setBrushAlpha(alpha, 'alpha') }] : []),
  ], x, y);
}

/** The gizmo settings popover: grid steps, angle steps and size (kept in Preferences). */
let gzPop: HTMLElement | null = null;
function gizmoSettings(anchor: HTMLElement) {
  if (gzPop) { gzPop.remove(); gzPop = null; return; }
  gzPop = h('div.pk-pop.sym-pop', { role: 'dialog', 'aria-label': 'Gizmo settings' }, h('div.ap-head', {}, h('b', { text: 'Gizmo' })),
    toggleRow('Show the gizmo', () => GZ.show, (v) => { if (v !== GZ.show) toggleGizmo(); }, 'Arrows, rings and handles on the selected decal in Move, Rotate and Scale (the eye button does the same)'),
    toggleRow('Depth arrows', () => !!PREFS.decDepthArrows, (v) => setPrefs({ decDepthArrows: v }), 'In Surface mode: two arrows through a planar decal you drag to set how deep it projects (seen from the side)'),
    h('div.menu-sep'),
    slider({ label: 'Grid steps', min: 0.001, max: 0.1, step: 0.001, def: 0.01, curve: 'log', get: () => PREFS.decGrid ?? 0.01, set: (v) => setPrefs({ decGrid: v }), fmt: (v) => (v * 100).toFixed(v < 0.01 ? 2 : 1) + '%', title: 'Shift while moving or scaling snaps in steps of this share of the model’s size' }),
    slider({ label: 'Angle steps', min: 1, max: 90, step: 1, def: 15, get: () => PREFS.decAngle ?? 15, set: (v) => setPrefs({ decAngle: v }), fmt: (v) => v + '°', title: 'Shift while rotating snaps every this many degrees' }),
    slider({ label: 'Size', min: 0.3, max: 3, step: 0.05, def: 0.75, get: () => PREFS.decGizmo ?? 0.75, set: (v) => setPrefs({ decGizmo: v }), fmt: (v) => Math.round(v * 100) + '%' }));
  document.body.appendChild(gzPop);
  const r = anchor.getBoundingClientRect(); gzPop.style.left = Math.min(innerWidth - gzPop.offsetWidth - 8, Math.max(8, r.left - 200)) + 'px'; gzPop.style.top = r.bottom + 4 + 'px';
  const out = (e: Event) => { if (gzPop && !gzPop.contains(e.target as Node) && !anchor.contains(e.target as Node)) { gzPop.remove(); gzPop = null; document.removeEventListener('pointerdown', out, true); } };
  setTimeout(() => document.addEventListener('pointerdown', out, true));
}

// ---------------------------------------------------------------- keyboard
function setupShortcuts(canvas: HTMLCanvasElement) {
  installExtensions({ addCommand: (id, label, run) => addExtraCommand({ id, label, group: 'Extensions', keys: [], run }), removeCommand: removeExtraCommand });
  const paint = () => S.mode === 'paint'; const pathTool = () => S.tool === 'path' && S.mode === 'paint';
  const nextCh = () => { const keys = Object.keys(VIEWS).slice(1, 7); const i = keys.indexOf(S.disp.view); C.view(keys[(i + 1) % keys.length]); };
  const tool = (id: ToolId, label: string, keys: string[]) => ({ id: 'tool.' + id, label, group: 'Tools', keys, run: () => C.setTool(id), when: paint });
  registerCommands([
    { id: 'view.maskoff', label: 'Stop viewing a mask', group: 'View', keys: ['Escape'], run: () => setMaskView(null), when: () => !!maskView.L },
    { id: 'file.new', label: 'New project', group: 'File', keys: ['Ctrl+Alt+N'], run: () => newProjectDialog() },
    { id: 'file.open', label: 'Open project', group: 'File', keys: ['Ctrl+O'], run: () => openProjectDialog() },
    { id: 'file.save', label: 'Save', group: 'File', keys: ['Ctrl+S'], run: () => C.save() },
    { id: 'file.saveas', label: 'Save as', group: 'File', keys: ['Ctrl+Shift+S'], run: () => C.saveAs() },
    { id: 'file.snapshots', label: 'Snapshots', group: 'File', keys: ['Ctrl+Alt+S'], run: () => { if (M.model && !matLabActive()) void import('../io/snapshots').then((m) => m.snapshotsDialog()); } },
    { id: 'file.export', label: 'Export textures', group: 'File', keys: ['Ctrl+Shift+E'], run: () => exportDialog() },
    { id: 'edit.undo', label: 'Undo', group: 'Edit', keys: ['Ctrl+Z'], run: () => C.undo() },
    { id: 'edit.redo', label: 'Redo', group: 'Edit', keys: ['Ctrl+Shift+Z', 'Ctrl+Y'], run: () => C.redo() },
    { id: 'edit.cut', label: 'Cut layers', group: 'Edit', keys: ['Ctrl+X'], run: () => C.cutSelected(), when: () => paint() && !window.getSelection()?.toString() },
    { id: 'edit.copy', label: 'Copy layers', group: 'Edit', keys: ['Ctrl+C'], run: () => C.copySelected(), when: () => paint() && !window.getSelection()?.toString() },
    { id: 'edit.paste', label: 'Paste layers', group: 'Edit', keys: ['Ctrl+V'], run: () => C.pasteLayersHere(false), when: paint },
    { id: 'edit.pastereplace', label: 'Replace all layers with copied', group: 'Edit', keys: ['Ctrl+Shift+V'], run: () => C.pasteLayersHere(true), when: paint },
    { id: 'edit.prefs', label: 'Preferences', group: 'Edit', keys: ['Ctrl+,'], run: () => preferencesDialog() },
    { id: 'app.quick', label: 'Quick search', group: 'Edit', keys: ['Shift+/'], run: () => openPalette('all') },
    { id: 'app.palette', label: 'Quick actions', group: 'Edit', keys: ['Ctrl+Shift+P'], run: () => openPalette('action') },
    { id: 'layer.rename', label: 'Rename layer', group: 'Layers', keys: ['F2'], run: () => renameActive(), when: () => paint() && !!activeLayer() && (overLayers() || !overViewport()) },
    { id: 'layer.newpaint', label: 'New paint layer', group: 'Layers', keys: ['Ctrl+Alt+P'], run: () => C.addPaintLayer(), when: paint },
    { id: 'layer.newfill', label: 'New fill layer', group: 'Layers', keys: ['Ctrl+Alt+F'], run: () => C.addFillLayer(null), when: paint },
    { id: 'layer.newfolder', label: 'New folder', group: 'Layers', keys: ['Ctrl+Alt+G'], run: () => C.addFolder(), when: paint },
    { id: 'layer.dup', label: 'Duplicate layer', group: 'Layers', keys: ['Ctrl+D'], run: () => C.duplicateSelected(), when: paint },
    { id: 'layer.group', label: 'Group into folder', group: 'Layers', keys: ['Ctrl+G'], run: () => C.groupSelection(), when: paint },
    { id: 'layer.merge', label: 'Merge layers / merge down', group: 'Layers', keys: ['Ctrl+E'], run: () => C.mergeLayers(), when: paint },
    { id: 'layer.ungroup', label: 'Ungroup folder', group: 'Layers', keys: ['Ctrl+Shift+G'], run: () => C.ungroupSelected(), when: paint },
    { id: 'layer.quickmask', label: 'Quick mask on / off', group: 'Layers', keys: ['Shift+Q'], run: () => C.quickMask(), when: paint },
    { id: 'view.roblox', label: 'Preview like Roblox on / off', group: 'View', keys: [], run: () => C.setRobloxLook(!(S.disp as any).roblox), when: paint },
    { id: 'layer.hide', label: 'Show / hide layer', group: 'Layers', keys: ['H'], run: () => C.toggleSelectedVisible(), when: paint },
    { id: 'layer.delete', label: 'Delete layer', group: 'Layers', keys: ['Delete'], run: () => C.deleteSelected(), when: () => paint() && S.tool !== 'path' && S.tool !== 'decal' },
    tool('brush', 'Paint', ['1', 'B']), tool('eraser', 'Eraser', ['2', 'E']), tool('path', 'Path', ['3', 'P']), tool('poly', 'Polygon fill', ['4', 'G']),
    tool('decal', 'Decals and text', ['5']), tool('sun', 'Sun light', ['6', 'U']), tool('geo', 'Geometry mask', ['7', 'K']), tool('picker', 'Material picker', ['I']),
    tool('stencil', 'Projection', ['8', 'J']), tool('clone', 'Clone', ['9', 'O']), tool('smudge', 'Smudge', ['0', 'N']), tool('particle', 'Particle brush', ['Q']), tool('gradient', 'Gradient', ['T']), tool('hide', 'Hide parts', ['Y']), tool('cfill', 'Fill by color', ['V']),
    { id: 'view.showparts', label: 'Show hidden parts', group: 'View', keys: ['Alt+H'], run: () => showAllParts(), when: paint },
    { id: 'brush.smaller', label: 'Brush smaller', group: 'Tools', keys: ['['], run: () => { S.brush.size = clamp(Math.round(S.brush.size / 1.15), 2, 400); refreshWidgets(); } },
    { id: 'brush.bigger', label: 'Brush bigger', group: 'Tools', keys: [']'], run: () => { S.brush.size = clamp(Math.round(S.brush.size * 1.15), 2, 400); refreshWidgets(); } },
    { id: 'brush.maskswap', label: 'Swap mask paint black / white', group: 'Tools', keys: ['X'], run: () => { S.brush.maskValue = 1 - S.brush.maskValue; bus.emit('brush-material'); refreshWidgets(); }, when: paint },
    { id: 'decal.flipu', label: 'Flip decal horizontal (U)', group: 'Tools', keys: [], run: () => flipDecal(false), when: () => paint() && S.tool === 'decal' && !!DEC.sel },
    { id: 'decal.flipv', label: 'Flip decal vertical (V)', group: 'Tools', keys: [], run: () => flipDecal(true), when: () => paint() && S.tool === 'decal' && !!DEC.sel },
    { id: 'sym.toggle', label: 'Symmetry on / off', group: 'Tools', keys: ['L'], run: () => C.toggleSymmetry(), when: paint },
    { id: 'sym.x', label: 'Symmetry across X', group: 'Tools', keys: [], run: () => C.toggleSym('x'), when: paint },
    { id: 'sym.y', label: 'Symmetry across Y', group: 'Tools', keys: [], run: () => C.toggleSym('y'), when: paint },
    { id: 'sym.z', label: 'Symmetry across Z', group: 'Tools', keys: [], run: () => C.toggleSym('z'), when: paint },
    { id: 'sym.radial', label: 'Symmetry: radial', group: 'Tools', keys: [], run: () => C.toggleRadial(), when: paint },
    { id: 'snap.toggle', label: 'Snapping on / off', group: 'Tools', keys: ['Shift+Tab'], run: () => C.toggleSnap(), when: paint },
    { id: 'brush.lazy', label: 'Lazy mouse on / off', group: 'Tools', keys: ['D'], run: () => C.toggleLazy(), when: paint },
    { id: 'path.done', label: 'Path: finish', group: 'Tools', keys: ['Enter'], run: () => (pathEdit.ps || canLivePath() ? finishPath() : applyPath()), when: pathTool },
    { id: 'path.clear', label: 'Path: let go / clear', group: 'Tools', keys: ['Escape'], run: () => { if (xsel.on) clearXform(); else if (arcPlace.on) { arcPlace.on = false; bus.emit('paths'); } else finishPath(); }, when: pathTool },
    { id: 'path.selectall', label: 'Path: select all points (transform box)', group: 'Tools', keys: ['Ctrl+A'], run: () => { if (!selectAllPoints()) toast('Place at least two points first'); }, when: () => pathTool() && pathData.anchors.length > 0 },
    { id: 'path.removelast', label: 'Path: delete point (under the cursor, else the last)', group: 'Tools', keys: ['Backspace', 'Delete'], run: () => deletePathPoint(), when: pathTool },
    { id: 'view.split', label: '2D and 3D views', group: 'View', keys: ['F1'], run: () => setViewMode('split') },
    { id: 'view.3d', label: '3D view only', group: 'View', keys: ['F3'], run: () => setViewMode('3d') },
    { id: 'view.2d', label: '2D view only', group: 'View', keys: ['F2'], run: () => setViewMode('2d') },
    { id: 'view.swap', label: 'Swap the views', group: 'View', keys: ['F4'], run: () => swapViews() },
    { id: 'view.frame', label: 'Frame the model', group: 'View', keys: ['F'], run: () => { frameModel(); frame2D(); } },
    { id: 'view.material', label: 'Material view', group: 'View', keys: ['M'], run: () => C.view('pbr') },
    { id: 'view.channel', label: 'Next channel view', group: 'View', keys: ['C'], run: nextCh },
    { id: 'view.wire', label: 'Wireframe', group: 'View', keys: ['W'], run: () => C.setWireframe(!S.disp.wire) },
    { id: 'mode.bake', label: 'Painting / baking mode', group: 'View', keys: ['Ctrl+B'], run: () => (S.mode === 'bake' ? C.exitBake() : C.enterBake()) },
    { id: 'mode.leavebake', label: 'Leave baking mode', group: 'View', keys: ['Escape'], run: () => C.exitBake(), when: () => S.mode === 'bake' },
  ]);
  const typing = (e: KeyboardEvent) => /^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement).tagName) || document.querySelector('.modal-back');
  const pasteHere = () => !!M.model && S.mode === 'paint' && !matLabActive() && !toolLock.on;
  let pasteTimer = 0;
  document.addEventListener('paste', (e) => {
    clearTimeout(pasteTimer);
    if (e.defaultPrevented || typing(e as unknown as KeyboardEvent) || !pasteHere()) return;
    // a picture on the clipboard (a screenshot, a copied image) with the decal tool: the decal's picture
    const svg = drawingOn(e.clipboardData), pic = !svg && S.tool === 'decal' ? [...(e.clipboardData?.files || [])].find((f) => /^image\/(png|jpeg|webp|bmp)$/.test(f.type)) : undefined;
    e.preventDefault(); if (pic) { clearTimeout(pasteTimer); void C.importDecalFile(pic); return; } void C.pasteAny(svg);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Alt') { setAlt(true); e.preventDefault(); }
    if (typing(e)) return;
    // hold Space for the hand (pan) with any tool, like Photoshop
    if (e.code === 'Space' && !e.ctrlKey && !e.altKey) { e.preventDefault(); if (!e.repeat) setSpace(true); return; }
    if (decalKey(e)) { e.preventDefault(); return; }
    const clip = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey ? e.key.toLowerCase() : '';
    if (clip === 'c' && S.tool === 'decal' && DEC.sel && S.mode === 'paint' && !matLabActive() && !toolLock.on && !window.getSelection()?.toString()) { e.preventDefault(); void C.copyDecal(DEC.sel); return; }
    // Ctrl+V is left to the browser, whose paste event brings what the clipboard holds
    if (clip === 'v' && pasteHere()) { clearTimeout(pasteTimer); pasteTimer = window.setTimeout(() => C.pasteLayersHere(false), 250); return; }
    dispatch(e);
  });
  window.addEventListener('keyup', (e) => { if (e.key === 'Alt') setAlt(false); if (e.code === 'Space') setSpace(false); });
  window.addEventListener('blur', () => { setAlt(false); setSpace(false); });
}
export { appRoot };
