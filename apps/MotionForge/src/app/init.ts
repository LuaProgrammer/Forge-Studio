import { selectionDrawing } from '../io/drawing-files';
import { extApi, extHost, installExtensions } from './extensions';
import { compositionToDocument } from '../io/drawing-export';
import { documentSvg } from '../io/drawing-svg';
import { pasteDrawing } from '../io/vforge-import';
import { extractBundle } from '@forge/drawing/exchange';
import { noteActive } from '../io/note-recent';
import { CMDS } from './commands';
import { setValue } from '../anim/keyframes';
import { runCmd } from './commands';
import { KeyMap } from './keymap';
import { buildStatusZoom, initDrop } from './layout';
import { buildShell } from './shell';
import { buildPanels, panelCommands, panels, startView } from './panels';
import { openProjectsFromWindows } from './open-requests';
import { loadEngine } from '../engine';
import { onClose } from '@forge/desktop';
import { installAppShell } from '../ui/appshell';
import { initTooltips } from '../ui/tooltip';
import { installSliderGlide } from '@forge/controls/mathfield';
import { buildMenus } from './menus';
import { Docs } from '../core/documents';
import { isGroup, normalizeOrder } from '@forge/motion/core/groups'; import { groupLayers, moveLayersTo, ungroupLayer } from '../core/group-edit';
import { Hist } from '../core/history';
import { selectLayer, setParent } from '../core/layer-ops';
import { evalLayer } from '@forge/motion/core/model/interp';
import { initFollowPath } from '../anim/follow-path';
import { evalProp } from '@forge/motion/core/model/motion';
import { P } from '@forge/motion/core/model/project';
import { $$, clamp } from '@forge/motion/core/util';
import { loadDemo } from '../demos/demos';
import { Exporter } from '../io/exporter';
import { FontList, FontSource } from '../io/fonts';
import { Importer } from '../io/importer';
import { Play } from '../anim/playback';
import { Sounds, mixSounds } from '../audio/sound';
import { Assets } from '@forge/motion/core/model/project';
import { Autosave, loadAssetsFrom, loadSession, normalizeProject, openProjectObj, projectJSON } from '../io/persistence';
import { loadFonts } from '../io/project-fonts';
import { onPaintReady } from '@forge/drawing/renderer/paint';
import { StartPage } from '../ui/home/start-page';
import { renderFrameCanvas } from '@forge/motion/render/draw';
import { gradPoints, layerBounds, layerWorld } from '@forge/motion/render/geometry';
import { warpMap, warpUnmap } from '@forge/motion/render/warp';
import { setMode } from '../sheet/mode';
import { Sheet } from '../sheet/sheet';
import { S } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { setMotionHost } from '@forge/motion/host';
import { renderModel } from '../model3d/render';
// 3D model layers are drawn by three.js, which stays in MotionForge.
setMotionHost({ renderModel });
import { Tools } from '../tools/canvas-tools';
import { Fit } from '../tools/curve-fit';
import { Measure } from '../tools/measure';
import { Nodes, enterNodeEdit } from '../tools/node-editor';
import { Builder } from '../tools/shape-builder';
import { TextEdit } from '../tools/text-edit';
import { textToShapes } from '../tools/text-shapes';
import { Tip } from '../ui/components/tips';
import { LibraryPanel } from '../ui/library/panel';
import { EaseUI } from '../ui/easing/ease-panel';
import { alignLayers } from '../ui/properties/align';
import { addHelper } from '../ui/properties/section-helpers';
import { applyPtPreset } from '../ui/properties/section-particles';
import { Pop } from '../ui/status-popups';
import { initTheme } from '../ui/theme';
import { applyUIScale } from '../ui/uiscale';
import { Graph } from '../ui/timeline/graph';
import { Timeline } from '../ui/timeline/timeline';
import { UI } from '../ui/ui';
import { Guides } from '../view/guides';
import { shapeHandles } from '../view/shape-handles';
import { Snap } from '../view/snap';
import { View } from '../view/viewport';
import { Box } from '../view/transform-box';
import { exportVideo } from '../io/video';
import { closeToolbox } from '../ui/toolbox';
import { ControlBar } from '../ui/control-bar';
import { activateTool } from '../tools/tool-list';


export async function init() {
  applyUIScale();
  await loadEngine();
  buildPanels(buildShell());
  installAppShell(); initTooltips({ cls: 'vf-tip' }); installSliderGlide();
  Object.assign(CMDS, panelCommands());
  installExtensions();
  buildMenus(); initDrop(); buildStatusZoom(); ControlBar.init();
  $$('.mtab').forEach(t => t.onclick = () => setMode(t.dataset.mode));
  View.init(); Timeline.init(); EaseUI.buildDock(); LibraryPanel.init(document.getElementById('pane-library')!);
  initTheme();
  Docs.onHome = (shown) => {
    if (shown) closeToolbox();
    document.body.classList.toggle('mf-home', shown);
    document.querySelector('.mb-home')?.classList.toggle('active', shown);
    if (shown) StartPage.show(); else StartPage.hide();
    UI.title();
    // The canvases were hidden: let everything measure itself again.
    if (!shown) requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  };
  Docs.onLoad = () => { LibraryPanel.fill(); void LibraryPanel.sync(); };
  Docs.onStart = startView;
  const home = document.querySelector('.mb-home') as HTMLElement;
  home.onclick = () => Docs.showHome();
  home.oncontextmenu = (e) => { e.preventDefault(); Docs.stripMenu(e.clientX, e.clientY); };
  await restoreSession();
  startView();
  S.fitPending = true; UI.refreshAll(); View.fit(); FontList.init();
  if (!Docs.list.length || Prefs.startScreen) Docs.showHome();
  addEventListener('beforeunload', () => { void Autosave.save(); });
  // The desktop window waits for this before it closes.
  onClose(async () => { await noteActive(); await Autosave.save(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void Autosave.save(); });
  void openProjectsFromWindows();
  // Patterns and picture fills load on their own time: draw again when one is ready.
  onPaintReady(() => View.request());
  initFollowPath(evalLayer);
  (window as any).MF = { get P() { return P; }, noteActive, recents: () => import('../io/recents'), get ext() { return extApi(); }, extHost, Importer, Play, Sounds, mixSounds, Assets, activateTool, Fit, Tools, shapeHandles, evalLayer, Builder, UI, normalize: normalizeProject, S, Sheet, Exporter, View, Timeline, renderFrameCanvas, loadDemo, setMode, Hist, setValue, evalProp, runCmd, Docs, Nodes, TextEdit, textToShapes, FontSource, FontList, openProjectObj, projectJSON, enterNodeEdit, selectLayer, setParent, Prefs, gradPoints, layerBounds, layerWorld, KeyMap, warpMap, warpUnmap, Snap, Guides, alignLayers, applyPtPreset, addHelper, Pop, Tip, CMDS, panels, groupLayers, ungroupLayer, moveLayersTo, normalizeOrder, isGroup, Measure, LibraryPanel, Graph, Box, exportVideo, Drawing: { selectionDrawing, pasteDrawing, compositionToDocument, documentSvg, extractBundle } };
}

/** The tabs from last time. Nothing open (or nothing saved yet) means the app starts on Home. */
async function restoreSession() {
  Docs.list = []; Docs.active = 0; Hist.reset();
  const session = await loadSession().catch(() => null);
  if (session?.docs.length) {
    try {
      await loadAssetsFrom(session.assets);
      await loadFonts(session.fonts);
      Docs.list = session.docs.map((d) => Object.assign(Docs.make(normalizeProject(d.project), { uid: d.uid, fileName: d.fileName, filePath: d.filePath }), { savedSig: d.savedSig || null }));
      Docs.active = clamp(session.active || 0, 0, Docs.list.length - 1);
      Docs.load(Docs.list[Docs.active]); Hist.reset();
    } catch (e) { console.warn('restore failed', e); Docs.list = []; Docs.active = 0; }
  }
  Autosave.ready = true;
}
