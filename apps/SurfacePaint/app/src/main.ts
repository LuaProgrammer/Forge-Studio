import * as SvgDoc from './proc/svgdoc';
import * as ExtMod from './ui/extensions';
import { installDropdowns } from '@forge/controls/dropdown';
import { installNumberInputs } from '@forge/controls/numbox';
import * as SvgEdit from './proc/svgedit';
import * as SvgOps from './proc/svgops';
import * as Splines from './proc/splines';
import { initLayerBrush } from './painting/layerbrush';
import * as UVC from './viewport/uvcheck';
import { uvEditTest } from './uvedit';
import * as Snaps from './io/snapshots';
import * as PrevModels from './library/previewmodels';
import * as PrevModelsUI from './library/previewmodelsui';
import * as AssetFile from './library/assetfile';
import { BRAND } from './brand';
import * as GradLive from './painting/gradlive';
import * as SliceMod from './paths/slice';
import * as SnapMod from './painting/snap';
import * as HideParts from './viewport/hideparts';
// SurfacePaint entry point.
import * as PMAT from './proc/procmat';
import * as MATLAB from './proc/matlab';
import { mountAxisGizmo } from './viewport/axisgizmo';
import * as PROC from './painting/procbrush';
import * as SYM from './painting/symmetry';
import * as Dock from './ui/dock';
import * as THREE from 'three';
import { initRenderer, readRT, renderer, canvasBlob, nativeEncode } from './gl/gpu';
import { switchSet } from './layers/sets';
import * as PathShape from './paths/pathshape';
import * as PP from './painting/particlesim';
import { arcPlace } from './viewport/viewport';
import { exportMapCanvas } from './io/export';
import { allocResolution, G } from './core/core';
import { S } from './core/state';
import { initViewport } from './viewport/viewport';
import { beginStroke, endStroke, live, pathDabs } from './painting/stroke';
import { clearHistory, history, H } from './core/history';
import { materialFromLibrary, syncLayerTextures } from './layers/layers';
import { api } from './io/api';
import { library, loadLibrary } from './io/library';
import { newProjectFromMesh, startWatcher } from './io/meshio';
import { startAutosave } from './io/project';
import { M } from './core/model';
import { buildApp } from './ui/app';
import { refreshPreviewModels } from './library/previewmodels';
import { checkRecovery, newProjectDialog, openPendingProject } from './ui/dialogs';
import { TS } from './layers/sets';
import * as Paths from './paths/paths';
import * as Stroke from './painting/stroke';
import * as UVI from './painting/uvislands';
import * as Sel from './painting/selection';
import * as FX from './library/fxassets';
import * as FXT from './library/fxthumbs';
import { inkStats } from './layers/inklines';
import { applyUiBrightness } from './ui/theme';
import { applyAppearance } from './ui/appearance';
import { initTooltips } from './ui/tooltip';
import { PREFS, setPrefs } from './core/prefs';
import * as GZM from './decals/decalgizmo';
import { evalMask, warmGenerators } from './layers/masks';
import * as Cmd from './ui/commands';
import * as Bake from './baking/bake';
import * as Proj from './io/project';
import * as MeshIO from './io/meshio';
import * as Viewport from './viewport/viewport';
import * as CamP from './viewport/campresets';
import * as PrevM from './library/previewmodels';
import * as Multi from './layers/multi';
import * as Lmod from './layers/layers';
import { DEC, _dbg as DecDbg } from './decals/decals';
import { _decalScreen, _depthScreen } from './decals/decaltool';
import { smartFromLayer, applySmart, neededMaps } from './layers/smart';
import { composite as compositeNow, _belowStats as belowStats } from './layers/compositor';
import * as Geo from './layers/geomask';
import { meshMaps, modelMesh, markAll as markAllNow } from './core/core';
import { bus, h, nextFrame } from './util';
import * as LIGHT from './gl/lighting';
import * as Toast from './ui/toast';
import * as Palette from './ui/palette';
import * as WsTabs from './ui/wstabs';
import * as Engine from './proc/engine';

function fatal(msg: string) {
  document.body.appendChild(h('div.fatal', {}, h('div', {}, h('h1', { text: `${BRAND.name} could not start` }), h('p', { text: msg }))));
}

async function boot() {
  const root = document.getElementById('app')!;
  const canvas = buildApp(root);
  applyUiBrightness();   // the interface brightness from Preferences
  applyAppearance();     // corner radius, menu borders, UI scale
  installDropdowns({ fit: true }); installNumberInputs();   // the suite's dropdown and number box for every plain one
  initTooltips({ cls: 'sp-tip', dashLead: false });        // themed tooltips for every title (above everything)
  try { initRenderer(canvas); } catch (e: any) { fatal(`This browser could not start WebGL 2, which ${BRAND.name} needs. Use a recent Chrome or Edge with hardware acceleration turned on. (` + e.message + ')'); return; }
  allocResolution(1024);
  initViewport(canvas);
  initLayerBrush();
  // no browser right-click menu (Save as, Print, Share…) anywhere in the app: our own menus show where they make sense;
  // text boxes keep it for copy and paste
  document.addEventListener('contextmenu', (e) => { const t = e.target as HTMLElement; if (!t.closest?.('input, textarea, [contenteditable="true"]')) e.preventDefault(); });
  mountAxisGizmo(canvas.parentElement as HTMLElement);
  await nextFrame();
  try { const inf = await api.info(); if ((inf as any).native) { nativeEncode.on = true; document.documentElement.classList.add('native'); } } catch { /* offline: banner via bus */ }
  await refreshPreviewModels();  // your thumbnail models (quick: just the file list)
  await loadLibrary();
  // a project double-clicked in Explorer opens straight away; later ones arrive when the window comes to the front
  window.addEventListener('focus', () => { openPendingProject(); });
  if (!(await openPendingProject())) {
    const recovered = await checkRecovery();
    // the start screen is in the empty viewport; with it turned off, the New project window opens
    if (!recovered && PREFS.startScreen === false) newProjectDialog({ startup: true });
  }
  startWatcher();
  startAutosave();
  window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  (window as any).__sp = { get ext() { return ExtMod.extApi(); }, ExtMod, SPL: Splines, SVGD: SvgDoc, SVGE: SvgEdit, SVGO: SvgOps, UVC, UVI, Sel, UVE: uvEditTest, Snaps, PM: PrevModels, PMUI: PrevModelsUI, AssetFile, PREFS, Grad: GradLive, Slice: SliceMod, Snap: SnapMod, Hide: HideParts, ENG: Engine, UI: { toast: Toast.toast, openPalette: Palette.openPalette, WS: WsTabs }, LIGHT, setPrefs, PMAT, MATLAB, CamP, PrevM, S, library, M, history, H, G: () => G, readRT, R: renderer, C: Cmd, Bake, Proj, MeshIO, meshMaps, TS, Paths, Stroke, Viewport, Multi, Lmod, DEC, DecDbg, decalScreen: _decalScreen, depthScreen: _depthScreen, Geo, Dock, Exp: { exportMapCanvas, canvasBlob, nativeEncode }, Sets: { switchSet }, PathShape, arcPlace, PP, FX, FXT, SYM, PROC, THREE, modelMesh, bus, inkStats, Masks: { evalMask, warm: warmGenerators }, GZM, Smart: { smartFromLayer, applySmart, neededMaps }, Comp: { composite: compositeNow, stats: belowStats, markAll: markAllNow } };
}
boot().catch((e) => { console.error(e); fatal(e?.message || String(e)); });
