import { CMDS } from './commands';
import { setValue } from '../anim/keyframes';
import { runCmd } from './commands';
import { KeyMap } from './keymap';
import { buildStatusZoom, initDrop } from './layout';
import { buildShell } from './shell';
import { buildPanels, panelCommands, panels } from './panels';
import { openProjectsFromWindows } from './open-requests';
import { loadEngine } from '../engine';
import { connectNative } from '../io/neutralino';
import { installAppShell } from '../ui/appshell';
import { initTooltips } from '../ui/tooltip';
import { installSliderGlide } from '../ui/mathfield';
import { buildMenus } from './menus';
import { Docs } from '../core/documents';
import { groupLayers, isGroup, moveLayersTo, normalizeOrder, ungroupLayer } from '../core/groups';
import { Hist } from '../core/history';
import { setParent } from '../core/layer-ops';
import { evalLayer } from '../core/model/interp';
import { evalProp } from '../core/model/motion';
import { P, newProject } from '../core/model/project';
import { $$, clamp, store } from '../core/util';
import { loadDemo } from '../demos/demos';
import { Exporter } from '../io/exporter';
import { FontList, FontSource } from '../io/fonts';
import { loadAssetsFrom, normalizeProject, openProjectObj } from '../io/persistence';
import { renderFrameCanvas } from '../render/draw';
import { gradPoints, layerBounds, layerWorld } from '../render/geometry';
import { warpMap, warpUnmap } from '../render/warp';
import { setMode } from '../sheet/mode';
import { Sheet } from '../sheet/sheet';
import { S } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { Tools } from '../tools/canvas-tools';
import { Fit } from '../tools/curve-fit';
import { Measure } from '../tools/measure';
import { Nodes, enterNodeEdit } from '../tools/node-editor';
import { Builder } from '../tools/shape-builder';
import { TextEdit } from '../tools/text-edit';
import { textToShapes } from '../tools/text-shapes';
import { Tip } from '../ui/components/tips';
import { EaseUI } from '../ui/easing/ease-panel';
import { alignLayers } from '../ui/properties/align';
import { addHelper } from '../ui/properties/section-helpers';
import { applyPtPreset } from '../ui/properties/section-particles';
import { Pop } from '../ui/status-popups';
import { initTheme } from '../ui/theme';
import { applyUIScale } from '../ui/uiscale';
import { Timeline } from '../ui/timeline/timeline';
import { UI } from '../ui/ui';
import { Grid } from '../view/grid';
import { Guides } from '../view/guides';
import { shapeHandles } from '../view/shape-handles';
import { Snap } from '../view/snap';
import { View } from '../view/viewport';


export async function init() {
  connectNative();
  applyUIScale();
  await loadEngine();
  buildPanels(buildShell());
  installAppShell(); initTooltips(); installSliderGlide();
  Object.assign(CMDS, panelCommands());
  buildMenus(); initDrop(); buildStatusZoom();
  $$('.mtab').forEach(t => t.onclick = () => setMode(t.dataset.mode));
  View.init(); Timeline.init(); EaseUI.buildDock();
  initTheme();
  let ok = false;
  const saved = store.get('docs', null);
  if (saved && saved.docs && saved.docs.length) {
    try { await loadAssetsFrom(saved.assets); Docs.list = saved.docs.map(d => Object.assign(Docs.make(normalizeProject(d.project), { fileName: d.fileName }), { savedSig: d.savedSig || null })); Docs.active = clamp(saved.active || 0, 0, Docs.list.length - 1); Docs.load(Docs.list[Docs.active]); Hist.reset(); ok = true; } catch (e) { console.warn('restore failed', e); Docs.list = []; }
  }
  if (!ok) {
    const old = store.get('autosave', null);
    Docs.list = [Docs.make(newProject())]; Docs.active = 0; Docs.load(Docs.list[0]); Hist.reset();
    if (old && old.project && old.project.layers && old.project.layers.length) { try { await openProjectObj(old); store.del('autosave'); } catch (e) { } }
  }
  S.fitPending = true; UI.refreshAll(); View.fit(); FontList.init();
  void openProjectsFromWindows();
  (window as any).MF = { get P() { return P; }, Fit, Tools, shapeHandles, evalLayer, Builder, UI, normalize: normalizeProject, S, Sheet, Exporter, View, Timeline, renderFrameCanvas, loadDemo, setMode, Hist, setValue, evalProp, runCmd, Docs, Nodes, TextEdit, textToShapes, FontSource, enterNodeEdit, setParent, Prefs, gradPoints, layerBounds, layerWorld, KeyMap, warpMap, warpUnmap, Snap, Grid, Guides, alignLayers, applyPtPreset, addHelper, Pop, Tip, CMDS, panels, groupLayers, ungroupLayer, moveLayersTo, normalizeOrder, isGroup, Measure };
}
