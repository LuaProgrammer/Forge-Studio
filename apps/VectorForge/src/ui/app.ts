import { flowIntoShape, releaseFromShape, textAndShape, textsInShape } from '../core/textinshape';
import { drawingOn } from '@forge/drawing/exchange';
import { ShapesTool } from '../core/tools/shapes-tool';
import { PatternTool } from '../core/tools/pattern-tool';
import { recolorDialog } from './recolor';
import { iconBoxesDialog } from './iconboxes';
import { customMenu, extApi, extensionsManager, extensionsWithAI, installUserExtensions } from './userext';
import { spriteSheetDialog } from './spritesheet';
import { HalftonePanel } from './panels/halftone';
import { CleanupPanel } from './panels/cleanup';
import { aboutDialog } from './about';
import { pickSaveFormat } from './saveformat';
import { encodeDocument, formatOfPath, SAVE_FORMATS, type SaveFormat } from '../io/save-formats';
import { loadCustomShapes } from './shapefields';
import { ArtboardTool } from '../core/tools/artboard-tool';
import { setLooks } from '../core/tools/draw';
import { BRAND } from '../brand';
import { keepCornerInDoc, rectCorner } from '@forge/drawing/geometry/corners';
import { allArtboards } from '../core/artboards';
import { loadCustomCorners } from './cornerdialog';
import { about, apply, invert, multiply, rotate, scale as scaleM, type Vec } from '@forge/drawing/math/matrix';
import { Editor, type ToolId } from '../core/editor';
import { Store } from '@forge/drawing/model/store';
import { createDocument, createNode, uid } from '@forge/drawing/model/factory';
import { type Style, type TextNode, type VDocument, type VNode } from '@forge/drawing/model/types';
import type { PathEffect } from '@forge/drawing/geometry/effects';
import { clearGeometryCache, selectionBounds, worldBounds } from '@forge/drawing/geometry/compute';
import { engine } from '@forge/drawing/geometry/boolean';
import { loadWasmEngine } from '../core/geometry/wasm';
import * as cmd from '@forge/drawing/commands';
import { dynamicOffset, fillBetweenPaths, linkedOffset } from '../core/extensions';
import { traceBitmapDialog } from './tracedialog';
import { radialDialog } from './radialdialog';
import { CmykPanel } from './panels/cmyk';
import { loremDialog } from './loremdialog';
import { exportDialog } from './exportdialog';
import { CalligraphyTool, PaintBucketTool, SprayTool, TweakTool } from '../core/tools/ink-tools';
import { commandPalette } from './palette';
import { findPanel } from './finddialog';
import { SymbolsPanel } from './panels/symbols';
import { TextPathPanel } from './panels/textpath';
import { putOnPath, removeFromPath, textAndPath, textsOnPath } from '../core/textonpath';
import { EffectsPanel } from './panels/effects';
import { Solid3DPanel } from './panels/solid3d';
import { makeSolid3D, releaseSolid3D, removeSolid3D, selectedSolids, updateSolid3D } from '@forge/drawing/solid3d';
import type { Solid3DKind } from '@forge/drawing/geometry/solid3d';
import { objectsToSymbol } from '../core/symbols';
import { markerFromObjects } from '../core/markermake';
import { arrangeDialog } from './arrangedialog';
import { snapshotsPanel, takeSnapshot } from './snapshots';
import { historyPanel } from './history';
import { applyStatusHeight, applyUIScale } from './uiscale';
import { busy } from './busy';
import { launchFiles, listen, native, onClose } from '@forge/desktop';
import { baseName, canPickFolders, defaultFolder, dirName, openDialog, pickFolder, readPath, rememberRecent, saveDialog, writeInto, writePath, pickSavePath, writeFilePath, type Folder } from '../io/files';
import { notifySaved } from './notify';
import { SwatchBar } from './swatchbar';
import { isGradient, makeSwatch, MAX_PINS } from './swatch-lib';
import { StatusBar } from './statusbar';
import { CommandBar } from './commandbar';
import { updateNotice } from '@forge/controls/updates';
import { barZone, movableBar, placeBar, stripZone, toolsZone, type BarPlace } from '@forge/controls/barmove';
import { StartPage } from './startscreen';
import { forgetChanges, listRecents, loadRecent, noteRecent, removeRecent, type RecentDoc } from '../io/recents';
import { cutPath, division, flatten, fracture, pathfinder, splitPath, strokeToPath } from '../core/pathfinder';
import { SelectTool } from '../core/tools/select-tool';
import { DirectTool } from '../core/tools/direct-tool';
import { PenTool, ShapeTool, TextTool } from '../core/tools/create-tools';
import { ShapeBuilderTool } from '../core/tools/shape-builder';
import { ArcTool, CurvatureTool, LineTool, PencilTool, PolyStarTool, SpiralTool } from '../core/tools/draw-tools';
import { applyWorld, EraserTool, KnifeTool, LassoTool, ScissorsTool } from '../core/tools/edit-tools';
import { LiquifyTool } from '../core/tools/liquify';
import { WidthTool } from '../core/tools/width-tool';
import { BlendTool } from '../core/tools/blend-tool';
import { SymmetryTool } from '../core/tools/symmetry-tool';
import { installSymmetry } from '../core/symmetry';
import { expandBlend, isBlend, makeBlend, releaseBlend } from '../core/blend';
import { IntertwineTool } from '../core/tools/intertwine-tool';
import { makeIntertwine, releaseIntertwine, selectedIntertwine } from '../core/intertwine';
import { MeshTool } from '../core/tools/mesh-tool';
import { PathEraserTool } from '../core/tools/path-eraser';
import { EnvelopeWarpTool } from '../core/tools/envelope-warp';
import { PerspectiveWarpTool } from '../core/tools/perspective-warp';
import { WARP_EFFECTS } from '@forge/drawing/geometry/effects';
import { EyedropperTool, GradientTool, HandTool, MeasureTool, ZoomTool } from '../core/tools/util-tools';
import { setCornerRadius } from '../core/tools/corner-widgets';
import { listProjects, loadAutosave, loadProject, loadSession, parseDoc, saveProject, saveSessionText, serializeDoc } from '../io/project';
import { MotionBridge, copyMotionJSON } from '../io/motion-bridge';
import { pickFile, readAsDataURL, safeName } from '../io/download';
import { CanvasView, isTyping } from './canvas-view';
import { PropertiesPanel } from './panels/properties';
import { LayersPanel } from './panels/layers';
import { ColorPanel, GradientPanel } from './panels/color';
import { SwatchesPanel } from './panels/swatches';
import { GlobalColorsPanel } from './panels/globalcolors';
import { AlignPanel, PathfinderPanel, StrokePanel, TransformPanel, TransparencyPanel } from './panels/arrange';
import { documentDialog, provideFiles, type DocSpecX, type FilesHooks } from './docdialog';
import { canPatternToObjects, objectsToPattern, patternToObjects } from './docpatterns';
import { askText, askYesNo, cornerDialog, nineSlicePreview, projectsDialog, shortcutsDialog, sizeDialog, type DocSpec, pausePreviews, previewStore, windowHost } from './dialogs';
import { preferencesDialog } from './prefs-dialog';
import type { Paint } from '@forge/drawing/model/types';
import { h, svgIcon, toast } from './dom';
import { docChecks, docGridSettings } from './canvassettings';
import { modal } from './dialogs';
import { deskOf } from './page-backdrop';
import { patchGrid } from '../core/docgrid';
import type { DocGrid } from '@forge/drawing/model/types';
import { evalMath, installSliderGlide, syncRangesSoon } from '@forge/controls/mathfield';
import { installDropdowns } from '@forge/controls/dropdown';
import { DropButton } from './components/dropbutton';
import { selectSame, selectSamePanel } from './selectsame';
import { NumberBox, installNumberInputs } from '@forge/controls/numbox';
import { openColorPopup } from './components/colorpopup';
import { colorHost } from './components/painthost';
import { noteCopied, setLiveStore } from './components/props';
import { docExtras, embedBundle, extractBundle, placeNodes, type NodeBundle } from '@forge/drawing/placement';
import { goTo } from './goto';
import { KEEP_DEFAULT, keepSummary, keptKeys } from '../core/keepstyle';
import { familyList, typeHooks } from '@forge/drawing/geometry/typeset';
import { perspectiveWidget } from './perspwidget';
import { installPerspectiveGrid, PerspectiveGridTool, presetGrid, toggleGrid } from '../core/tools/perspgrid-tool';
import { attachToPlane, perspLeaves, releaseFromPlane } from '../core/perspgrid';
import { fontFileFor } from '../io/fonts';
import { LibraryPanel, libraryActions, overLibrary } from './panels/library';
import { hoverObjectZone, objectZoneAt } from './objdrop';
import { initTooltips } from './tooltip';
import { installAppShell } from './appshell';
import { UNITS } from '@forge/drawing/units';
import { setRulersVisible } from './canvas-view';
import { contextMenu, type CtxItem } from './ctxmenu';
import { Keymap, type Action } from './keymap';
import { fileLinks, fileSource, followFiles } from '../io/filelink';
import { placeLinked } from '../core/liblink';
import { alignNow } from './aligncontrols';
import { scaleNodes } from '../core/scale';
import { scaleRules } from './controlbar';
import { MenuBar, type MenuItem } from './menubar';
import { Toolbox, TOOL_META, RETIRED_TOOLS, COLUMN_NAMES, type ToolColumns } from './toolbox';
import { ControlBar, loadSnapPrefs } from './controlbar';
import { PanelHost, type BarKey, type Layout, type ToolsSlot } from './workspace';
import { Documents } from './documents';
import { CombinedPanel } from './panels/combined';
import { TaskBar } from './taskbar';
import { PageBar } from './pagebar';
import { onPrefs, PREFS, setPrefs, grabSensitivity, doubleClickMs } from './prefs';
import { ICONS, type IconName } from './icons';
import { applyTheme } from './theme';
import { defaultFillStroke, swapFillStroke } from './widgets';

interface ClipboardData extends NodeBundle {
  svg: string;
  /** Paste Style: the first copied object's whole appearance, its path effects and (text) its font. */
  style?: Style; effects?: PathEffect[]; font?: Pick<TextNode, 'fontFamily' | 'fontWeight' | 'fontStyle' | 'fontSize' | 'lineHeight' | 'letterSpacing'>;
}
/** Select › Same, in the menu bar and the canvas menu: the window, the usual pairs, then one thing at a time. */
const SAME_MENU: (string | null)[] = [
  'select.sameDialog', null, 'select.sameStyle', 'select.sameFillStroke', 'select.sameFill', 'select.sameStroke', 'select.sameStrokeStyle', 'select.sameStrokeWidth',
  'select.sameOpacity', 'select.sameBlend', null, 'select.sameType', 'select.sameSize', 'select.sameCorners', 'select.sameEffects', 'select.sameFont', null,
  'select.sameTag', 'select.sameOriginal',
];

/** Application shell: Illustrator-style layout, Inkscape-style keys, SurfacePaint-style themes. */
export class App {
  readonly store: Store;
  readonly editor: Editor;
  readonly canvas: CanvasView;
  readonly keys = new Keymap();
  private host!: PanelHost;
  toolbox!: Toolbox;
  props!: PropertiesPanel;
  /** For tests and the console. */
  prefs = () => PREFS;
  setPrefs = setPrefs;
  selectionBounds = () => selectionBounds(this.store);
  private appEl!: HTMLElement;
  private toolsWrap!: HTMLElement;
  private swatchBar!: SwatchBar;
  private statusBar!: StatusBar;
  private commandBar!: CommandBar;
  private controlWrap!: HTMLElement;
  private swatchWrap!: HTMLElement;
  private stripWrap!: HTMLElement;
  private commandsWrap!: HTMLElement;
  private barsTop!: HTMLElement;
  private barsBottom!: HTMLElement;
  private control!: ControlBar;
  readonly docs: Documents;
  taskbar!: TaskBar;
  pagebar!: PageBar;
  private status!: HTMLSpanElement;
  private coords!: HTMLSpanElement;
  private zoomNB!: NumberBox;
  private engineBadge!: HTMLSpanElement;
  private toolLabel!: HTMLSpanElement;
  private clipboard: ClipboardData | null = null;
  private autosaveTimer = 0;
  private home!: StartPage;
  /** When each open document was last edited (by uid), for "Edited … ago" on the Home tab. */
  private lastEdit = new Map<string, number>();
  private recentTimer = 0;
  readonly bridge: MotionBridge;
  private svgCache: ((ids: string[]) => string) | null = null;
  readonly panels: Record<string, { title: string; icon: IconName; el: HTMLElement }>;
  private untitled = 1;
  private fillStroke!: CombinedPanel;
  private xfAlign!: CombinedPanel;
  private library!: LibraryPanel;
  private find!: { el: HTMLElement; focus: () => void };
  /** The extension API (`vf`), for the console and tests. */
  get ext() { return extApi(this.editor, this.keys); }
  /** Open a panel by id; sections of the combined panels (color, stroke, align…) open their panel there. */
  /**
   * Effect › 3D and Materials › Extrude & Bevel / Revolve / Inflate / Rotate: the selected shapes become live 3D
   * objects of that type (an object already 3D changes type), and the 3D and Materials panel opens for its settings.
   */
  private apply3D(kind: Solid3DKind) {
    const s = this.store, made: string[] = [];
    const solids = selectedSolids(s);
    if (solids.length) {
      for (const id of solids) { const err = updateSolid3D(s, id, (p) => { p.kind = kind; }); if (err) { toast(err); return; } made.push(id); }
    } else {
      for (const id of cmd.topLevelSelection(s)) {
        const r = makeSolid3D(s, id, kind);
        if ('error' in r) { toast(r.error); continue; }
        made.push(r.id);
      }
    }
    if (!made.length) { toast('Select a shape or text to give it a 3D effect'); return; }
    s.setSelection(made);
    s.commit(`3D ${kind === 'plane' ? 'rotate' : kind}`);
    this.openPanel('solid3d');
  }

  openPanel(id: string) {
    for (const [pid, c] of [['fillstroke', this.fillStroke], ['transformalign', this.xfAlign]] as const) if (c.has(id)) { this.host.open(pid); c.focus(id); return; }
    this.host.open(id);
  }

  constructor(private root: HTMLElement) {
    applyTheme();
    loadCustomCorners();
    installSliderGlide();
    initTooltips({ cls: 'vf-tip' });
    this.store = new Store();
    this.editor = new Editor(this.store);
    const ed = this.editor;
    // Every <select> becomes a Dropdown; number boxes resolve `Name.prop` in the open document.
    installDropdowns();
    installNumberInputs();
    setLiveStore(() => this.store);
    ed.options.nudge = PREFS.nudge;
    ed.options.marqueeCorners = PREFS.marqueeCorners !== false;
    ed.visualBBox = PREFS.bbox !== 'geometric';
    ed.options.scaleStroke = PREFS.scaleStroke === true;
    ed.options.scaleCorners = !!PREFS.scaleCorners;
    ed.keepStrokeWidth = !!PREFS.keepStrokeWidth;
    ed.keepLastUsed = !!PREFS.keepLastUsed;
    ed.keepProps = PREFS.keepProps ?? [...KEEP_DEFAULT];
    // OpenType features and variable axes: HarfBuzz reads the installed font files; once one is ready, text in that
    // family is measured and drawn again with it (and Properties shows what the font offers).
    typeHooks.load = (family, weight, italic) => fontFileFor(family, weight, italic);
    typeHooks.ready = (family) => {
      const s = this.store ?? ed.store, f = family.toLowerCase();
      for (const n of Object.values(s.doc.nodes)) if (n.type === 'text' && familyList(n.fontFamily).some((x) => x.toLowerCase() === f)) s.changed(n.id);
      s.emit('selection'); ed.requestRender();
    };
    ed.setKeepLastUsed = (on) => { ed.keepLastUsed = on; setPrefs({ keepLastUsed: on }); ed.currentStyle = { ...ed.currentStyle }; ed.status(on ? `Keep last used: on (${keepSummary(ed.keepProps)})` : 'Keep last used: off'); };
    onPrefs((c) => { if (!('keepProps' in c)) return; ed.keepProps = PREFS.keepProps ?? [...KEEP_DEFAULT]; ed.currentStyle = { ...ed.currentStyle }; ed.store.emit('change'); });
    // Keep last used: a kept property given to a selected object (or one inside a selected group), by any panel or
    // tool, becomes the next new object's. Fill and stroke paints go through setStyle (it also resets their boxes).
    Store.afterStyle = (store, id, style) => {
      if (store !== ed.store || !ed.keepLastUsed) return;
      let sel = false;
      for (let n = store.get(id); n && !sel; n = n.parent ? store.get(n.parent) : undefined) sel = store.selection.includes(n.id);
      if (!sel) return;
      const keys = keptKeys(ed.keepProps).filter((k) => k !== 'fill' && k !== 'stroke' && k in style);
      if (!keys.length) return;
      const next = { ...ed.currentStyle } as unknown as Record<string, unknown>;
      for (const k of keys) { const v = (style as Record<string, unknown>)[k]; if (v === undefined) delete next[k]; else next[k] = v; }
      ed.currentStyle = next as unknown as typeof ed.currentStyle;
    };
    loadSnapPrefs(ed);
    cmd.duplicateSettings.place = PREFS.duplicatePlace ?? 'top';
    Object.assign(ed.cues, PREFS.canvas ?? {});
    setLooks(PREFS.canvas?.looks);
    onPrefs((c) => { if (c.canvas) { setLooks(PREFS.canvas?.looks); ed.requestRender(); } });
    // Turned off, new objects are back to 1 px at once; the panels with nothing selected are redrawn either way.
    onPrefs((c) => { if (!('keepStrokeWidth' in c)) return; ed.keepStrokeWidth = !!c.keepStrokeWidth; ed.currentStyle = { ...ed.currentStyle }; ed.store.emit('selection'); });
    ed.grabPx = grabSensitivity(); ed.doubleClickMs = doubleClickMs();
    ed.unit = PREFS.unit ?? 'px';
    setRulersVisible(PREFS.rulers !== false);
    for (const t of [
      new SelectTool(ed), new DirectTool(ed), new LassoTool(ed),
      new PenTool(ed), new CurvatureTool(ed),
      new PencilTool(ed), new LineTool(ed), new ArcTool(ed), new SpiralTool(ed),
      new ShapeTool(ed, 'rect'), new ShapeTool(ed, 'roundrect'), new ShapeTool(ed, 'ellipse'), new PolyStarTool(ed, 'polygon'), new PolyStarTool(ed, 'star'), new ShapesTool(ed),
      new TextTool(ed),
      new EraserTool(ed), new ScissorsTool(ed), new KnifeTool(ed),
      new ShapeBuilderTool(ed),
      new PaintBucketTool(ed), new TweakTool(ed), new SprayTool(ed), new CalligraphyTool(ed),
      new GradientTool(ed), new PatternTool(ed), new EyedropperTool(ed), new MeasureTool(ed), new HandTool(ed), new ZoomTool(ed), new ArtboardTool(ed),
      new MeshTool(ed), new EnvelopeWarpTool(ed), new PerspectiveWarpTool(ed), new PathEraserTool(ed),
      new LiquifyTool(ed), new WidthTool(ed), new BlendTool(ed), new SymmetryTool(ed), new IntertwineTool(ed), new PerspectiveGridTool(ed),
    ]) ed.register(t);
    installSymmetry(ed);
    installPerspectiveGrid(ed);
    this.canvas = new CanvasView(ed);
    perspectiveWidget(ed, this.canvas.el);
    this.docs = new Documents(ed);
    this.hooks();
    // Panels
    const props = new PropertiesPanel(ed);
    this.props = props;
    props.onOpenPanel = (id) => this.openPanel(id);
    props.onRunAction = (id) => this.keys.run(id);
    const color = new ColorPanel(ed);
    const gradient = new GradientPanel(ed);
    gradient.onEditStop = (i) => color.editStop(i);
    const sec = (id: string, title: string, icon: IconName, el: HTMLElement) => ({ id, title, icon, el });
    const symbols = new SymbolsPanel(ed);
    symbols.dropAt = (x, y) => { const r = this.canvas.el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? ed.viewport.toWorld({ x: x - r.left, y: y - r.top }) : null; };
    this.fillStroke = new CombinedPanel('fillstroke', [
      sec('color', 'Color', 'color', color.el), sec('swatches', 'Swatches', 'swatches', new SwatchesPanel(ed).el),
      sec('gradient', 'Gradient', 'gradient', gradient.el), sec('stroke', 'Stroke', 'stroke', new StrokePanel(ed).el),
      sec('transparency', 'Transparency', 'transparency', new TransparencyPanel(ed).el),
    ]);
    // Transform lives in Properties (and its own panel); this one is only Align and Distribute now.
    this.xfAlign = new CombinedPanel('transformalign', [sec('align', 'Align and Distribute', 'align', new AlignPanel(ed).el)]);
    this.library = new LibraryPanel(ed);
    { const reveal = libraryActions.reveal; libraryActions.reveal = (id) => { this.host?.open('library'); reveal?.(id); }; }
    this.find = findPanel(ed);
    this.panels = {
      properties: { title: 'Properties', icon: 'properties', el: props.el },
      layers: { title: 'Layers', icon: 'layers', el: (() => { const lp = new LayersPanel(ed); lp.onKey = (id) => this.keys.run(id); lp.onObjectMenu = (x, y) => this.layerObjectMenu(x, y); return lp.el; })() },
      fillstroke: { title: 'Fill and Stroke', icon: 'color', el: this.fillStroke.el },
      transformalign: { title: 'Align and Distribute', icon: 'align', el: this.xfAlign.el },
      transform: { title: 'Transform', icon: 'transform', el: new TransformPanel(ed).el },
      pathfinder: { title: 'Pathfinder', icon: 'pathfinder', el: new PathfinderPanel(ed).el },
      symbols: { title: 'Symbols', icon: 'symbols', el: symbols.el },
      effects: { title: 'Path Effects', icon: 'pathEffects', el: new EffectsPanel(ed).el },
      solid3d: { title: '3D and Materials', icon: 'solid3d', el: new Solid3DPanel(ed).el },
      library: { title: 'Libraries', icon: 'library', el: this.library.el },
      globals: { title: 'Global Colors', icon: 'globalColors', el: new GlobalColorsPanel(ed).el },
      textpath: { title: 'Text on Path', icon: 'textPath', el: new TextPathPanel(ed).el },
      halftone: { title: 'Halftone', icon: 'halftone', el: new HalftonePanel(ed).el },
      cleanup: { title: 'Clean Up Path', icon: 'cleanPath', el: new CleanupPanel(ed).el },
      cmyk: { title: 'CMYK Checker', icon: 'cmyk', el: new CmykPanel(ed).el },
      find: { title: 'Find / Replace', icon: 'find', el: this.find.el },
      selectsame: { title: 'Select Same', icon: 'select', el: selectSamePanel(ed) },
      snapshots: { title: 'Snapshots', icon: 'duplicate', el: snapshotsPanel(ed) },
      history: { title: 'History', icon: 'history', el: historyPanel(ed, (c) => this.keys.run(c)) },
    };
    // The user's own shapes (Shapes tool › My shapes) before any document is drawn, so theirs stay live shapes.
    loadCustomShapes();
    this.registerActions();
    installUserExtensions(ed, this.keys);
    this.layout();
    ed.setTool('select');
    this.bridge = new MotionBridge(this.store);
    this.bindStore();
    this.bindKeys();
    installAppShell(this.keys);
    this.bindClipboard();
    this.bindDrop();
    this.boot();
  }

  private hooks() {
    const ed = this.editor, s = this.store;
    ed.hooks.askSize = (title, done) => sizeDialog(title, done);
    // Objects dragged from the canvas onto the Libraries panel are saved there (the move itself is undone).
    // …and onto any other object drop zone (the Custom Pattern window) they are handed over as a copy.
    ed.hooks.panelDrop = (x, y) => {
      const zone = objectZoneAt(x, y);
      if (zone?.zone.objects) { zone.zone.objects(cmd.topLevelSelection(s)); zone.el.classList.remove('drop'); return true; }
      if (!overLibrary(x, y)) return false; void this.library.addSelection(); return true;
    };
    ed.hooks.panelDragOver = (x, y) => {
      hoverObjectZone(x, y, 'objects');
      const over = x >= 0 ? overLibrary(x, y) : null;
      document.querySelectorAll('.lib-panel.drop').forEach((e) => e !== over && e.classList.remove('drop'));
      over?.classList.add('drop');
    };
    ed.hooks.cornerOptions = (targets) => {
      if (!targets.length) return;
      const n = s.get(targets[0].node);
      const style = n?.type === 'rect' ? n.cornerStyle : n?.type === 'star' ? n.cornerStyle : n?.type === 'path' ? n.d[targets[0].sub]?.nodes[targets[0].i]?.cs : undefined;
      cornerDialog(targets[0].r, (n?.type === 'rect' ? rectCorner(n, targets[0].i) : style) ?? 'round',
        (r, st) => { s.revert(); keepCornerInDoc(s, st); setCornerRadius(ed, targets, r, st); s.emit('change'); },
        (ok) => { if (ok) s.commit('Corners'); else { s.revert(); ed.requestRender(); } }, targets.length, () => { s.revert(); ed.requestRender(); });
    };
  }

  // ───────────── actions ─────────────
  private registerActions() {
    const s = this.store, ed = this.editor;
    const sel = () => cmd.topLevelSelection(s).length > 0;
    const two = () => cmd.topLevelSelection(s).length > 1;
    // A command that needs a selection says so when it's grayed out (its menu row's tooltip).
    const A = (id: string, label: string, cat: string, run: () => void, enabled?: () => boolean): Action => ({ id, label, cat, run, enabled,
      why: enabled === sel ? () => 'Select an object first' : enabled === two ? () => (cmd.topLevelSelection(s).length ? 'Select two or more objects first' : 'Select an object first') : undefined });
    const tools = (Object.keys(TOOL_META) as ToolId[]).filter((id) => !RETIRED_TOOLS.has(id)).map((id) => A(`tool.${id}`, `${TOOL_META[id].name} tool`, 'Tools', () => this.toolbox.pick(id)));
    const pf = (op: Parameters<typeof pathfinder>[1], label: string) => A(`path.pf.${op}`, label, 'Path', () => pathfinder(s, op), two);
    const al = (m: cmd.AlignMode, label: string) => A(`align.${m}`, label, 'Object', () => alignNow(ed, m), sel);
    const snap = ed.snapper.settings;
    const showGrid = (p: Partial<DocGrid>) => { patchGrid(s.doc, p); s.emit('change'); ed.requestRender(); this.statusBar?.refresh(); };
    const snapToggle = (k: 'enabled' | 'smart' | 'pixel' | 'point' | 'grid', label: string) => () => { snap[k] = !snap[k]; setPrefs({ snap: { ...snap } }); toast(`${label} ${snap[k] ? 'on' : 'off'}`); this.control.schedule(); if (k === 'enabled') this.commandBar.render(); ed.requestRender(); };
    this.keys.registerAll([
      ...tools,
      A('file.new', 'New…', 'File', () => this.newDocument()),
      A('file.open', 'Open…', 'File', () => this.openDialog()),
      A('file.close', 'Close', 'File', () => this.docs.close(this.docs.index, () => this.blankDoc())),
      A('file.save', 'Save', 'File', () => this.save()),
      A('file.saveAs', 'Save As…', 'File', () => this.saveAs()),
      A('file.import', 'Import / Place…', 'File', () => this.importFiles()),
      A('file.placeLinked', 'Place Linked File…', 'File', () => void this.placeLinkedFile()),
      A('file.export', 'Export…', 'File', () => exportDialog(ed)),
      A('file.exportPNG', 'Quick Export PNG (1×, 2×, 4×)', 'File', () => this.exportPNG([1, 2, 4], true, sel() ? cmd.topLevelSelection(s) : undefined)),
      A('file.exportSVG', 'Export SVG', 'File', () => this.exportSVG(sel() ? cmd.topLevelSelection(s) : undefined)),
      A('file.exportPDF', 'Export PDF…', 'File', () => void this.exportPDF(sel() ? cmd.topLevelSelection(s) : undefined)),
      A('file.exportInkscape', 'Save as Inkscape SVG (lossless)', 'File', () => this.exportSVG(undefined, true)),
      A('file.download', 'Save a Copy…', 'File', () => void this.saveAs(true)),
      A('file.saveTemplate', 'Save as Default Template', 'File', () => {
        const { filePath: _f, snapshots: _s, ...d } = s.doc;
        setPrefs({ template: JSON.stringify(d) });
        toast('New documents now start from this one (File › New)');
      }),
      A('file.clearTemplate', 'Clear Default Template', 'File', () => { setPrefs({ template: undefined }); toast('New documents start empty again'); }, () => !!PREFS.template),
      A('file.docProps', 'Document Setup…', 'File', () => this.documentSetup()),
      A('file.prefs', 'Preferences…', 'Edit', () => preferencesDialog(this.keys, () => this.keysChanged())),
      A('file.motion', 'Copy for Motion (JSON)', 'File', () => this.copyMotion()),
      A('file.svgApp', 'Open SVG Files with VectorForge…', 'File', () => void this.makeSvgApp()),
      A('window.nextDoc', 'Next Document', 'Window', () => this.docs.next(1)),
      A('window.prevDoc', 'Previous Document', 'Window', () => this.docs.next(-1)),
      A('edit.undo', 'Undo', 'Edit', () => { if (ed.tool.busy?.() || ed.tool.undo?.()) return; s.undo(); }),
      A('edit.redo', 'Redo', 'Edit', () => { if (ed.tool.busy?.() || ed.tool.redo?.()) return; s.redo(); }),
      A('edit.cut', 'Cut', 'Edit', () => { this.copy(); cmd.deleteSelection(s); }, sel),
      A('edit.copy', 'Copy', 'Edit', () => this.copy(), sel),
      A('edit.paste', 'Paste', 'Edit', () => this.pasteInternal(false)),
      A('edit.pasteInPlace', 'Paste in Place', 'Edit', () => this.pasteInternal(true)),
      A('edit.pasteStyle', 'Paste Style', 'Edit', () => this.pasteStyle(), sel),
      A('edit.pasteEffects', 'Paste Path Effects', 'Edit', () => this.pasteStyle('effects'), sel),
      A('object.goTo', 'Go to Selection', 'Object', () => { const ids = cmd.topLevelSelection(s); if (ids.length) goTo(ed, ids); }, sel),
      A('edit.duplicate', 'Duplicate', 'Edit', () => cmd.duplicate(s), sel),
      A('object.saveToLibrary', 'Save to Library', 'Object', () => { this.host.open('library'); void this.library.addSelection(); }, sel),
      A('edit.clone', 'Create Clone', 'Edit', () => cmd.cloneSelection(s), sel),
      A('edit.find', 'Find / Replace…', 'Edit', () => { this.openPanel('find'); setTimeout(() => this.find.focus(), 60); }),
      // Inkscape's Commands bar toggles (Preferences › Behavior › Transforms): what scaling does to strokes and corners.
      { ...A('transform.scaleCorners', 'Scale rounded corners', 'Object', () => { ed.options.scaleCorners = !ed.options.scaleCorners; setPrefs({ scaleCorners: ed.options.scaleCorners }); toast(`Scale rounded corners ${ed.options.scaleCorners ? 'on' : 'off'}`); this.commandBar.refresh(); }), checked: () => ed.options.scaleCorners },
      { ...A('transform.scaleStroke', 'Scale stroke width', 'Object', () => { ed.options.scaleStroke = !ed.options.scaleStroke; setPrefs({ scaleStroke: ed.options.scaleStroke }); toast(`Scale stroke width ${ed.options.scaleStroke ? 'on' : 'off'}`); this.commandBar.refresh(); }), checked: () => ed.options.scaleStroke },
      A('object.toPattern', 'Objects to Pattern', 'Object', () => { const e = objectsToPattern(ed); toast(e ? `“${e.name}” is now a pattern: find it in a fill or stroke’s Pattern list` : 'Select objects with a size to make a pattern'); }, sel),
      A('object.patternToObjects', 'Pattern to Objects', 'Object', () => { patternToObjects(ed); }, () => canPatternToObjects(s)),
      A('object.toSymbol', 'Objects to Symbol', 'Object', () => { if (objectsToSymbol(s)) s.commit('Objects to symbol'); }, sel),
      A('object.toMarker', 'Objects to Marker', 'Object', () => { const k = markerFromObjects(s); toast(k ? 'Marker made: find it in a stroke’s Markers list' : 'Select shapes with a size to make a marker'); }, sel),
      A('object.arrange', 'Arrange…', 'Object', () => arrangeDialog(ed), () => cmd.topLevelSelection(s).length > 1),
      A('edit.unlinkClone', 'Unlink Clone', 'Edit', () => cmd.unlinkSelection(s), () => s.selection.some((id) => s.get(id)?.type === 'clone')),
      A('edit.selectOriginal', 'Select Original', 'Edit', () => cmd.selectOriginal(s), () => s.selection.some((id) => s.get(id)?.type === 'clone')),
      A('edit.repeatTransform', 'Duplicate and Transform', 'Edit', () => this.repeatTransform(), () => sel() && !!ed.lastTransform),
      A('edit.delete', 'Delete', 'Edit', () => cmd.deleteSelection(s), () => sel() || s.layerPicks.size > 0),
      A('select.all', 'Select All', 'Select', () => cmd.selectAll(s)),
      A('select.allLayers', 'Select All in All Layers', 'Select', () => s.setSelection(ed.selectableNodes())),
      A('select.none', 'Deselect', 'Select', () => s.setSelection([])),
      A('select.invert', 'Invert Selection', 'Select', () => { const cur = new Set(s.selection); s.setSelection(ed.selectableNodes().filter((id) => !cur.has(id))); }),
      A('select.next', 'Select Next Object', 'Select', () => this.cycle(1)),
      A('select.prev', 'Select Previous Object', 'Select', () => this.cycle(-1)),
      A('select.sameDialog', 'Select Same…', 'Select', () => this.openPanel('selectsame')),
      A('select.sameFillStroke', 'Same Fill and Stroke', 'Select', () => selectSame(ed, ['fill', 'stroke']), sel),
      A('select.sameFill', 'Same Fill Color', 'Select', () => selectSame(ed, ['fill']), sel),
      A('select.sameStroke', 'Same Stroke Color', 'Select', () => selectSame(ed, ['stroke']), sel),
      A('select.sameStrokeStyle', 'Same Stroke Style', 'Select', () => selectSame(ed, ['strokeStyle']), sel),
      A('select.sameType', 'Same Object Type', 'Select', () => selectSame(ed, ['type']), sel),
      A('select.sameStyle', 'Same Style', 'Select', () => selectSame(ed, ['style']), sel),
      A('select.sameStrokeWidth', 'Same Stroke Width', 'Select', () => selectSame(ed, ['strokeWidth']), sel),
      A('select.sameOpacity', 'Same Opacity', 'Select', () => selectSame(ed, ['opacity']), sel),
      A('select.sameBlend', 'Same Blend Mode', 'Select', () => selectSame(ed, ['blend']), sel),
      A('select.sameSize', 'Same Size', 'Select', () => selectSame(ed, ['size']), sel),
      A('select.sameCorners', 'Same Corner Radius', 'Select', () => selectSame(ed, ['corners']), sel),
      A('select.sameEffects', 'Same Path Effects', 'Select', () => selectSame(ed, ['effects']), sel),
      A('select.sameFont', 'Same Font', 'Select', () => selectSame(ed, ['font']), sel),
      A('select.sameTag', 'Same Color Tag', 'Select', () => selectSame(ed, ['tag']), sel),
      A('select.sameOriginal', 'Same Original (Clones)', 'Select', () => selectSame(ed, ['original']), sel),
      A('edit.recolor', 'Recolor Artwork…', 'Edit', () => recolorDialog(ed), sel),
      A('object.group', 'Group', 'Object', () => cmd.group(s), sel),
      // Object › Blend (Illustrator's): make from two objects, release, expand.
      A('object.blendMake', 'Make Blend', 'Object', () => { const bt = ed.tools.get('blend') as BlendTool | undefined; if (makeBlend(s, bt?.steps ?? 5)) s.commit('Blend'); }, () => cmd.topLevelSelection(s).length === 2),
      A('object.blendRelease', 'Release Blend', 'Object', () => { const g = cmd.topLevelSelection(s).find((id) => isBlend(s, id)); if (g) { releaseBlend(s, g); s.commit('Release blend'); } }, () => cmd.topLevelSelection(s).some((id) => isBlend(s, id))),
      A('object.blendExpand', 'Expand Blend', 'Object', () => { const g = cmd.topLevelSelection(s).find((id) => isBlend(s, id)); if (g) { expandBlend(s, g); s.commit('Expand blend'); } }, () => cmd.topLevelSelection(s).some((id) => isBlend(s, id))),
      // Object › Intertwine (Illustrator's): make from two or more objects (and pick the overlaps), edit again, release.
      A('object.intertwineMake', 'Make Intertwine', 'Object', () => { if (makeIntertwine(s)) { s.commit('Make Intertwine'); this.editIntertwine(); } }, () => cmd.topLevelSelection(s).length >= 2),
      A('object.intertwineEdit', 'Edit Intertwine', 'Object', () => this.editIntertwine(), () => !!selectedIntertwine(s)),
      A('object.intertwineRelease', 'Release Intertwine', 'Object', () => { const g = selectedIntertwine(s); if (g) { if (ed.tool.id === 'intertwine') (ed.tool as IntertwineTool).done(); releaseIntertwine(s, g); s.commit('Release Intertwine'); } }, () => !!selectedIntertwine(s)),
      A('object.ungroup', 'Ungroup', 'Object', () => cmd.ungroup(s), sel),
      A('object.raise', 'Raise / Bring Forward', 'Object', () => cmd.zOrder(s, 'raise'), sel),
      A('object.lower', 'Lower / Send Backward', 'Object', () => cmd.zOrder(s, 'lower'), sel),
      A('object.top', 'Raise to Top / Bring to Front', 'Object', () => cmd.zOrder(s, 'top'), sel),
      A('object.bottom', 'Lower to Bottom / Send to Back', 'Object', () => cmd.zOrder(s, 'bottom'), sel),
      A('object.flipH', 'Flip Horizontal', 'Object', () => cmd.flip(s, 'x'), sel),
      A('object.flipV', 'Flip Vertical', 'Object', () => cmd.flip(s, 'y'), sel),
      A('object.rotCCW', 'Rotate 15° Counter-clockwise', 'Object', () => this.rotateBy(-15), sel),
      A('object.rotCW', 'Rotate 15° Clockwise', 'Object', () => this.rotateBy(15), sel),
      A('object.rot90CCW', 'Rotate 90° Counter-clockwise', 'Object', () => this.rotateBy(-90), sel),
      A('object.rot90CW', 'Rotate 90° Clockwise', 'Object', () => this.rotateBy(90), sel),
      A('object.grow', 'Scale Up by 2 px', 'Object', () => this.growBy(2), sel),
      A('object.shrink', 'Scale Down by 2 px', 'Object', () => this.growBy(-2), sel),
      A('object.lock', 'Lock', 'Object', () => { for (const id of s.selection) s.update(id, { locked: true }, true); s.setSelection([]); s.emit('change'); s.commit('Lock'); }, sel),
      A('object.unlockAll', 'Unlock All', 'Object', () => { for (const n of Object.values(s.doc.nodes)) if (n.locked && n.type !== 'layer') s.update(n.id, { locked: false }, true); s.emit('change'); s.commit('Unlock all'); }),
      A('object.hide', 'Hide', 'Object', () => { for (const id of s.selection) s.update(id, { visible: false }, true); s.setSelection([]); s.emit('change'); s.commit('Hide'); }, sel),
      A('object.showAll', 'Show All', 'Object', () => { for (const n of Object.values(s.doc.nodes)) if (!n.visible && n.type !== 'layer') s.update(n.id, { visible: true }, true); s.emit('change'); s.commit('Show all'); }),
      A('object.radial', 'Radial Array / Menu…', 'Object', () => { if (cmd.topLevelSelection(s).length) cmd.createRadial(s); else radialDialog(ed); }),
      A('object.newLayer', 'New Layer', 'Object', () => cmd.addLayer(s)),
      A('object.clipSet', 'Set Clip', 'Object', () => cmd.setClip(s, 'clip'), two),
      A('object.clipRelease', 'Release Clip', 'Object', () => cmd.releaseClip(s, 'clip'), () => cmd.topLevelSelection(s).some((id) => (s.get(id) as { clip?: string } | undefined)?.clip === 'clip')),
      A('object.maskSet', 'Set Mask', 'Object', () => cmd.setClip(s, 'mask'), two),
      A('object.maskRelease', 'Release Mask', 'Object', () => cmd.releaseClip(s, 'mask'), () => cmd.topLevelSelection(s).some((id) => (s.get(id) as { clip?: string } | undefined)?.clip === 'mask')),
      al('left', 'Align Left'), al('hcenter', 'Align Horizontal Centers'), al('right', 'Align Right'),
      al('top', 'Align Top'), al('vcenter', 'Align Vertical Centers'), al('bottom', 'Align Bottom'),
      A('path.toPath', 'Object to Path', 'Path', () => cmd.bakeSelection(s), sel),
      A('path.strokeToPath', 'Stroke to Path', 'Path', () => strokeToPath(s), sel),
      A('path.cleanUp', 'Clean Up Path…', 'Path', () => this.openPanel('cleanup'), sel),
      A('path.union', 'Union', 'Path', () => cmd.createBoolean(s, 'union'), sel),
      A('path.difference', 'Difference', 'Path', () => cmd.createBoolean(s, 'subtract'), sel),
      A('path.intersection', 'Intersection', 'Path', () => cmd.createBoolean(s, 'intersect'), sel),
      A('path.exclusion', 'Exclusion', 'Path', () => cmd.createBoolean(s, 'exclude'), sel),
      A('path.division', 'Division', 'Path', () => division(s), two),
      A('path.cutPath', 'Cut Path', 'Path', () => cutPath(s), two),
      A('path.combine', 'Combine', 'Path', () => cmd.combine(s), two),
      A('path.breakApart', 'Break Apart', 'Path', () => cmd.breakApart(s), sel),
      A('path.splitPath', 'Split Path', 'Path', () => splitPath(s), sel),
      A('path.fracture', 'Fracture', 'Path', () => fracture(s), two),
      A('path.flatten', 'Flatten', 'Path', () => flatten(s), two),
      A('path.inset', 'Inset', 'Path', () => cmd.offsetSelection(s, -PREFS.nudge), sel),
      A('path.outset', 'Outset', 'Path', () => cmd.offsetSelection(s, PREFS.nudge), sel),
      A('path.offset', 'Offset Path…', 'Path', () => this.offsetPrompt(), sel),
      A('path.simplify', 'Simplify', 'Path', () => cmd.simplifyPaths(s), sel),
      A('path.reverse', 'Reverse', 'Path', () => cmd.reversePaths(s), sel),
      A('path.expandCorners', 'Expand Live Corners', 'Path', () => cmd.bakeSelection(s), sel),
      // Greyed out until exactly one text and one path (or shape) are selected.
      A('path.textOnPath', 'Text Along a Path', 'Path', () => { if (putOnPath(s)) this.openPanel('textpath'); }, () => !!textAndPath(s)),
      A('path.removeFromPath', 'Remove Text from Path', 'Path', () => removeFromPath(s), () => textsOnPath(s).length > 0),
      A('path.flowIntoShape', 'Flow Text into Shape', 'Path', () => flowIntoShape(s), () => !!textAndShape(s)),
      A('path.releaseFromShape', 'Release Text from Shape', 'Path', () => releaseFromShape(s), () => textsInShape(s).length > 0),
      A('panel.textPath', 'Text on Path panel', 'Window', () => this.openPanel('textpath')),
      A('panel.history', 'History panel', 'Window', () => this.openPanel('history')),
      // Inkscape: arrows move by the nudge distance, Shift ×10, Alt one screen pixel (each rebindable).
      ...(['Left', 'Right', 'Up', 'Down'] as const).flatMap((d) => (['', '10', 'Px'] as const).map((m) => A(`edit.nudge${d}${m}`, `Nudge ${d.toLowerCase()}${m === '10' ? ' ×10' : m === 'Px' ? ' one screen pixel' : ''}`, 'Edit', () => {
        const st = m === 'Px' ? 1 / ed.viewport.zoom : (m === '10' ? 10 : 1) * ed.options.nudge;
        const dx = d === 'Left' ? -st : d === 'Right' ? st : 0, dy = d === 'Up' ? -st : d === 'Down' ? st : 0;
        for (const id of cmd.topLevelSelection(s)) cmd.translateWorld(s, id, dx, dy);
        ed.lastTransform = [1, 0, 0, 1, dx, dy];
        s.emit('change'); s.commit('Move');
      }, sel))),
      A('view.seamless', 'Seamless Texture (show the page tiled)', 'View', () => { const d = this.store.doc; d.seamless = d.seamless ? undefined : true; s.emit('change'); s.commit(d.seamless ? 'Seamless on' : 'Seamless off'); ed.requestRender(); this.statusBar.refresh(); }),
      pf('divide', 'Divide'), pf('trim', 'Trim'), pf('merge', 'Merge'), pf('crop', 'Crop'), pf('minusBack', 'Minus Back'),
      A('path.pf.outline', 'Outline', 'Path', () => pathfinder(s, 'outline'), sel),
      A('ext.dynamicOffset', 'Dynamic Offset', 'Extensions', () => dynamicOffset(s), sel),
      A('ext.linkedOffset', 'Linked Offset', 'Extensions', () => linkedOffset(s), sel),
      A('ext.traceBitmap', 'Trace Bitmap…', 'Extensions', () => { traceBitmapDialog(ed); }),
      A('ext.fillBetween', 'Fill Between Paths', 'Extensions', () => fillBetweenPaths(s), two),
      A('ext.radial', 'Radial Menu…', 'Extensions', () => radialDialog(ed)),
      // Effect › Pixelate › Color Halftone: its own panel, with live preview.
      A('effect.colorHalftone', 'Color Halftone…', 'Extensions', () => this.openPanel('halftone')),
      A('effect.extrude', 'Extrude & Bevel…', 'Effect', () => this.apply3D('extrude'), sel),
      A('effect.revolve', 'Revolve…', 'Effect', () => this.apply3D('revolve'), sel),
      A('effect.inflate', 'Inflate…', 'Effect', () => this.apply3D('inflate'), sel),
      A('effect.rotate3d', 'Rotate…', 'Effect', () => this.apply3D('plane'), sel),
      A('effect.materials', 'Materials…', 'Effect', () => this.openPanel('solid3d'), () => selectedSolids(this.store).length > 0),
      A('effect.release3d', 'Release 3D', 'Effect', () => { for (const id of selectedSolids(this.store)) releaseSolid3D(this.store, id); this.store.commit('Release 3D'); }, () => selectedSolids(this.store).length > 0),
      A('effect.remove3d', 'Remove 3D', 'Effect', () => { const back = selectedSolids(this.store).map((id) => removeSolid3D(this.store, id)).filter((x): x is string => !!x); if (back.length) { this.store.setSelection(back); this.store.commit('Remove 3D'); } }, () => selectedSolids(this.store).length > 0),
      A('ext.spriteSheet', 'Sprite Sheet…', 'Extensions', () => spriteSheetDialog(ed)),
      A('ext.iconBoxes', 'Icon Boxes…', 'Extensions', () => iconBoxesDialog(ed, () => spriteSheetDialog(ed)), sel),
      A('ext.import3d', 'Import 3D Model…', 'Extensions', () => { void import('./model3d/dialog3d').then((m) => m.import3dDialog(ed)); }),
      A('ext.lorem', 'Lorem Ipsum…', 'Extensions', () => loremDialog(ed)),
      A('ext.cmyk', 'CMYK Checker…', 'Extensions', () => this.openPanel('cmyk')),
      A('ext.manage', 'Manage Extensions…', 'Extensions', () => extensionsManager(ed)),
      A('ext.writeAI', 'Write an Extension with AI…', 'Extensions', () => extensionsWithAI()),
      A('ext.nineSlice', '9-Slice…', 'Extensions', () => nineSlicePreview(ed, cmd.topLevelSelection(s)[0]), () => cmd.topLevelSelection(s).length === 1),
      ...([['Left', 1, 0], ['Right', -1, 0], ['Up', 0, 1], ['Down', 0, -1]] as const).map(([d, x, y]) => A(`view.pan${d}`, `Scroll View ${d}`, 'View', () => { ed.viewport.panX += x * 40; ed.viewport.panY += y * 40; ed.requestRender(); })),
      A('view.zoomIn', 'Zoom In', 'View', () => this.canvas.zoomBy(1.25)),
      A('view.zoomOut', 'Zoom Out', 'View', () => this.canvas.zoomBy(0.8)),
      A('view.zoom100', 'Zoom 1:1', 'View', () => this.zoomTo(1)),
      A('view.zoomSelection', 'Zoom Selection', 'View', () => this.fitSelection()),
      A('view.zoomDrawing', 'Zoom Drawing', 'View', () => this.fitDrawing()),
      A('view.zoomPage', 'Zoom Page / Fit Artboard', 'View', () => this.canvas.fitArtboard()),
      A('view.outline', 'Outline View', 'View', () => { ed.outlineMode = !ed.outlineMode; ed.requestRender(); this.docs.label(); }),
      A('view.pixelGrid', 'Pixel Grid', 'View', () => { ed.showPixelGrid = !ed.showPixelGrid; ed.requestRender(); }),
      A('view.perspGrid', 'Perspective Grid', 'View', () => toggleGrid(ed)),
      A('view.persp1', 'One-Point Perspective', 'View', () => presetGrid(ed, 1)),
      A('view.persp2', 'Two-Point Perspective', 'View', () => presetGrid(ed, 2)),
      A('view.persp3', 'Three-Point Perspective', 'View', () => presetGrid(ed, 3)),
      A('view.perspLock', 'Lock Perspective Grid', 'View', () => { const g = s.doc.perspective; if (!g) return; s.doc.perspective = { ...g, locked: !g.locked }; s.commit(g.locked ? 'Unlock perspective grid' : 'Lock perspective grid'); ed.hooks.toolOptionsChanged?.(); }, () => !!s.doc.perspective),
      A('object.perspAttach', 'Put on Perspective Plane', 'Object', () => {
        const g = s.doc.perspective;
        if (!g?.active) { toast('Show the perspective grid and pick a plane first (the cube at the top left of the canvas)', 'error'); return; }
        const ids = cmd.topLevelSelection(s).filter((id) => !s.get(id)?.persp);
        const n = attachToPlane(s, ids, g.active);
        if (n) { s.commit('Put on perspective plane'); ed.requestRender(); } else toast('Nothing could go on that plane (pictures and clones can’t; the floor has no room above the horizon)', 'error');
      }, () => sel() && !!s.doc.perspective?.show && !!s.doc.perspective.active),
      A('object.perspRelease', 'Release from Perspective', 'Object', () => { if (releaseFromPlane(s, cmd.topLevelSelection(s))) { s.commit('Release from perspective'); ed.requestRender(); } }, () => cmd.topLevelSelection(s).some((id) => !!s.get(id)?.persp)),
      A('object.perspExpand', 'Expand Perspective', 'Object', () => {
        let n = 0;
        for (const id of cmd.topLevelSelection(s)) { if (!s.get(id)?.persp) continue; for (const leaf of perspLeaves(s, id)) if (cmd.bakeNode(s, leaf)) n++; s.update(id, { persp: undefined } as Partial<VNode>, true); }
        if (n) { s.commit('Expand perspective'); ed.requestRender(); }
      }, () => cmd.topLevelSelection(s).some((id) => !!s.get(id)?.persp)),
      A('view.showGrid', 'Grid', 'View', () => showGrid({ show: !s.doc.grid?.show })),
      A('view.isoGrid', 'Isometric Grid', 'View', () => showGrid({ type: s.doc.grid?.show && s.doc.grid.type === 'iso' ? 'rect' : 'iso', show: true })),
      A('view.gridSettings', 'Grid Settings…', 'View', () => { const el = docGridSettings(ed); modal('Grid', h('div', { class: 'gset-win' }, el)); }),
      A('view.rulers', 'Rulers', 'View', () => { setPrefs({ rulers: PREFS.rulers === false }); setRulersVisible(PREFS.rulers !== false); ed.requestRender(); }),
      A('view.guides', 'Guides', 'View', () => { snap.guides = !snap.guides; setPrefs({ snap: { ...snap } }); ed.requestRender(); }),
      A('view.snapping', 'Snapping', 'View', snapToggle('enabled', 'Snapping')),
      A('view.snapControls', 'Snapping controls', 'View', () => { if (!this.commandBar.items().includes('view.snapControls')) this.commandBar.setSnap(true); this.host.setFlag('commandBar', true); setTimeout(() => document.querySelector<HTMLElement>('.cb-snap .cb-snapdrop')?.click(), 0); }),
      A('view.smartGuides', 'Smart Guides', 'View', snapToggle('smart', 'Smart guides')),
      A('view.pointSnap', 'Snap to Point', 'View', snapToggle('point', 'Snap to point')),
      A('view.grid', 'Snap to Grid', 'View', () => { snapToggle('grid', 'Snap to grid')(); if (snap.grid && !s.doc.grid?.show) showGrid({ show: true }); }),
      A('view.pixelSnap', 'Snap to Pixel', 'View', snapToggle('pixel', 'Snap to pixel')),
      ...Object.entries({ fillStroke: 'color', layers: 'layers', align: 'align', transform: 'transform', swatches: 'swatches', pathfinder: 'pathfinder', stroke: 'stroke', gradient: 'gradient', symbols: 'symbols', effects: 'effects' })
        .map(([k, id]) => A(`panel.${k}`, `${{ color: 'Fill and Stroke', layers: 'Layers', align: 'Align and Distribute', transform: 'Transform', swatches: 'Swatches', pathfinder: 'Pathfinder', stroke: 'Stroke', gradient: 'Gradient', symbols: 'Symbols', effects: 'Path Effects' }[id]} panel`, 'Window', () => this.openPanel(id))),
      A('help.shortcuts', 'Keyboard Shortcuts', 'Help', () => shortcutsDialog(this.keys)),
      A('view.palette', 'Quick Search…', 'View', () => commandPalette(this.keys, this.menuIcons(), this.store)),
      A('view.quickActions', 'Quick Actions…', 'View', () => commandPalette(this.keys, this.menuIcons(), this.store, 'action')),
      A('file.snapshots', 'Snapshots…', 'File', () => this.openPanel('snapshots')),
      A('file.takeSnapshot', 'Take Snapshot', 'File', () => void takeSnapshot(ed)),
      A('help.start', 'Home', 'Help', () => this.startScreen()),
      A('help.updates', 'Check for Updates…', 'Help', () => void this.updates.check(true)),
      A('help.about', `About ${BRAND.name}`, 'Help', () => aboutDialog({ shortcuts: () => shortcutsDialog(this.keys), start: () => this.startScreen() })),
      A('paint.swap', 'Swap Fill and Stroke', 'Edit', () => swapFillStroke(ed)),
      A('paint.default', 'Default Fill and Stroke', 'Edit', () => defaultFillStroke(ed)),
    ]);
  }

  private keysChanged() { this.editor.options.nudge = PREFS.nudge; this.editor.options.marqueeCorners = PREFS.marqueeCorners !== false; this.editor.visualBBox = PREFS.bbox !== 'geometric'; Object.assign(this.editor.cues, PREFS.canvas ?? {}); setLooks(PREFS.canvas?.looks); this.editor.grabPx = grabSensitivity(); this.editor.doubleClickMs = doubleClickMs(); this.toolbox.render(); this.editor.requestRender(); }

  /** Icons shown in the menus (Inkscape shows them; the Path menu leans on them). */
  private menuIcons(): Record<string, IconName> {
    return {
      'path.toPath': 'toPath', 'path.strokeToPath': 'strokeToPath', 'path.cleanUp': 'cleanPath', 'path.union': 'union', 'path.difference': 'subtract', 'path.intersection': 'intersect',
      'path.exclusion': 'exclude', 'path.division': 'division', 'path.cutPath': 'cutPath', 'path.combine': 'combine', 'path.breakApart': 'breakApart',
      'path.splitPath': 'splitPath', 'path.fracture': 'fracture', 'path.flatten': 'flatten', 'path.inset': 'inset', 'path.outset': 'outset', 'path.offset': 'outset',
      'path.simplify': 'simplify', 'path.reverse': 'reverse', 'path.expandCorners': 'roundrect', 'tool.builder': 'builder',
      'path.pf.divide': 'pfDivide', 'path.pf.trim': 'pfTrim', 'path.pf.merge': 'pfMerge', 'path.pf.crop': 'pfCrop', 'path.pf.outline': 'pfOutline', 'path.pf.minusBack': 'pfMinusBack',
      'file.new': 'newDoc', 'file.open': 'folder', 'file.save': 'download', 'file.import': 'image', 'file.export': 'exportI', 'view.palette': 'search', 'edit.find': 'find', 'transform.scaleCorners': 'scaleCorners', 'transform.scaleStroke': 'scaleStroke', 'object.arrange': 'arrange', 'object.toSymbol': 'symbols', 'object.toMarker': 'markers', 'object.toPattern': 'pattern', 'object.intertwineMake': 'intertwine', 'object.intertwineEdit': 'intertwine', 'object.intertwineRelease': 'intertwine', 'object.patternToObjects': 'pattern', 'edit.clone': 'clone', 'edit.unlinkClone': 'unlink', 'edit.selectOriginal': 'select', 'file.snapshots': 'duplicate', 'file.takeSnapshot': 'duplicate', 'help.start': 'home', 'file.exportPNG': 'exportI', 'file.exportSVG': 'exportI', 'file.exportPDF': 'exportI', 'file.docProps': 'docSetup', 'file.prefs': 'settings',
      'edit.copy': 'copy', 'edit.cut': 'cut', 'edit.paste': 'paste', 'edit.pasteInPlace': 'paste', 'edit.pasteStyle': 'pasteStyle', 'edit.pasteEffects': 'pasteEffects', 'object.goTo': 'locate', 'object.ungroup': 'ungroup',
      'view.zoomSelection': 'zoomSel', 'view.zoomDrawing': 'zoomDrawing', 'view.zoomPage': 'zoomPage', 'view.zoomOut': 'zoomT',
      'panel.fillStroke': 'color', 'panel.layers': 'layers', 'panel.align': 'align', 'panel.transform': 'transform', 'panel.swatches': 'swatches', 'panel.pathfinder': 'pathfinder', 'panel.stroke': 'stroke', 'panel.gradient': 'gradient', 'panel.symbols': 'symbols', 'panel.effects': 'pathEffects', 'path.textOnPath': 'textPath', 'path.removeFromPath': 'textPath', 'path.flowIntoShape': 'textInShape', 'path.releaseFromShape': 'textInShape', 'panel.textPath': 'textPath', 'panel.history': 'history', 'select.sameDialog': 'select', 'file.saveAs': 'download', 'file.download': 'download', 'file.close': 'close',
      'edit.undo': 'undo', 'edit.redo': 'redo', 'edit.duplicate': 'duplicate', 'object.saveToLibrary': 'library', 'edit.delete': 'trash', 'object.group': 'group', 'object.lock': 'lock', 'object.hide': 'eyeOff',
      'object.flipH': 'flipH', 'object.flipV': 'flipV', 'object.radial': 'radial', 'object.newLayer': 'newLayer',
      'object.clipSet': 'clipMask', 'object.maskSet': 'clipMask', 'edit.repeatTransform': 'duplicate',
      'align.left': 'alignL', 'align.hcenter': 'alignHC', 'align.right': 'alignR', 'align.top': 'alignT', 'align.vcenter': 'alignVC', 'align.bottom': 'alignB',
      'view.zoomIn': 'zoomT', 'view.outline': 'outline', 'view.guides': 'guides', 'view.snapping': 'magnet', 'view.grid': 'snapGrid', 'view.pixelSnap': 'snapPixel', 'view.pointSnap': 'snapNodes', 'view.smartGuides': 'snapSmart',
      'help.shortcuts': 'keyboard', 'help.about': 'info', 'view.snapControls': 'magnet', 'view.gridSettings': 'snapGrid', 'file.motion': 'motion',
      'ext.dynamicOffset': 'outset', 'ext.linkedOffset': 'link', 'ext.traceBitmap': 'image', 'ext.fillBetween': 'combine', 'ext.radial': 'radial', 'ext.nineSlice': 'slice', 'ext.spriteSheet': 'tileGrid', 'ext.iconBoxes': 'iconBox', 'ext.manage': 'extensions', 'ext.writeAI': 'extensions', 'effect.colorHalftone': 'halftone', 'effect.extrude': 'solidExtrude', 'effect.revolve': 'solidRevolve', 'effect.inflate': 'solidInflate', 'effect.rotate3d': 'solidPlane', 'effect.materials': 'solidMaterials', 'panel.solid3d': 'solid3d', 'ext.lorem': 'lorem', 'ext.cmyk': 'cmyk', 'ext.import3d': 'model3d', 'ext.hueChanger': 'hueShift', 'ext.paletteFromArt': 'swatches', 'ext.stickerOutline': 'sticker', 'ext.longShadow': 'longShadow',
    };
  }

  private menus(): [string, MenuItem[]][] {
    const ed = this.editor, sn = ed.snapper.settings, host = () => this.host;
    const checkPanel = (id: string): MenuItem => ({ label: this.panels[id].title, run: () => host().toggle(id), check: () => host().isOpen(id) });
    // File › Open Recent: the files you opened or made (newest first), and a way to clear the list.
    const recentMenu = (): MenuItem[] => {
      const list = listRecents().slice(0, 15);
      if (!list.length) return [{ label: '(No recent files)', run: () => {} }];
      return [...list.map((r) => ({ label: r.name, run: () => void this.openRecent(r) })), null, { label: 'Clear Recent Files', run: () => { for (const r of listRecents()) void removeRecent(r.id); } }];
    };
    const chk = (id: string, check: () => boolean): MenuItem => ({ label: this.keys.actions.get(id)!.label, run: () => this.keys.run(id), check, key: this.keys.label(id) });
    return [
      ['File', ['file.new', 'file.open', { label: 'Open Recent', get sub() { return recentMenu(); } }, 'file.close', null, 'file.save', 'file.saveAs', 'file.download', { label: 'Template', sub: ['file.saveTemplate', 'file.clearTemplate'] }, null, 'file.import', 'file.placeLinked', null, 'file.export', 'file.exportPNG', 'file.exportSVG', 'file.exportPDF', 'file.exportInkscape', 'file.motion', null, { label: 'Snapshots', sub: ['file.takeSnapshot', 'file.snapshots'] }, null, 'file.docProps', 'file.svgApp']],
      ['Edit', ['edit.undo', 'edit.redo', 'panel.history', null, 'edit.cut', 'edit.copy', 'edit.paste', 'edit.pasteInPlace', 'edit.pasteStyle', 'edit.pasteEffects', 'edit.duplicate', { label: 'Clone', sub: ['edit.clone', 'edit.unlinkClone', 'edit.selectOriginal'] }, 'edit.repeatTransform', 'edit.delete', null, { label: 'Edit Colors', sub: ['edit.recolor'] }, 'edit.find', null, 'paint.swap', 'paint.default', null, 'file.prefs']],
      ['Object', ['object.group', 'object.ungroup', null, { label: 'Blend', sub: ['object.blendMake', 'object.blendRelease', 'object.blendExpand'] }, { label: 'Intertwine', sub: ['object.intertwineMake', 'object.intertwineEdit', 'object.intertwineRelease'] }, { label: 'Order', sub: ['object.top', 'object.raise', 'object.lower', 'object.bottom'] }, 'object.arrange', 'object.toSymbol', 'object.toMarker', { label: 'Pattern', sub: ['object.toPattern', 'object.patternToObjects'] },
        { label: 'Align', sub: ['align.left', 'align.hcenter', 'align.right', null, 'align.top', 'align.vcenter', 'align.bottom'] },
        { label: 'Transform', sub: ['object.rotCW', 'object.rotCCW', 'object.rot90CW', 'object.rot90CCW', 'object.flipH', 'object.flipV', 'object.grow', 'object.shrink'] },
        null, { label: 'Clip', sub: ['object.clipSet', 'object.clipRelease'] }, { label: 'Mask', sub: ['object.maskSet', 'object.maskRelease'] },
        null, 'object.lock', 'object.unlockAll', 'object.hide', 'object.showAll', null, 'object.radial', 'object.newLayer']],
      ['Path', ['path.toPath', 'path.strokeToPath', 'path.cleanUp', null, 'path.union', 'path.difference', 'path.intersection', 'path.exclusion', 'path.division', 'path.cutPath', null,
        'path.combine', 'path.breakApart', 'path.splitPath', 'path.fracture', 'path.flatten', null, 'path.inset', 'path.outset', 'path.offset', null,
        { label: 'Pathfinder', sub: ['path.pf.divide', 'path.pf.trim', 'path.pf.merge', 'path.pf.crop', 'path.pf.outline', 'path.pf.minusBack'] },
        'path.simplify', 'path.reverse', 'path.expandCorners', null, 'path.textOnPath', 'path.removeFromPath', 'path.flowIntoShape', 'path.releaseFromShape', null, 'tool.builder']],
      ['Select', ['select.all', 'select.allLayers', 'select.none', 'select.invert', null, 'select.next', 'select.prev', null, { label: 'Same', sub: SAME_MENU }]],
      ['Effect', [{ label: '3D and Materials', sub: ['effect.extrude', 'effect.revolve', 'effect.inflate', 'effect.rotate3d', null, 'effect.materials'] }, null, 'effect.release3d', 'effect.remove3d']],
      ['View', ['view.zoomIn', 'view.zoomOut', 'view.zoom100', 'view.zoomSelection', 'object.goTo', 'view.zoomDrawing', 'view.zoomPage', null,
        chk('view.outline', () => ed.outlineMode), chk('view.seamless', () => !!this.store.doc.seamless), chk('view.rulers', () => PREFS.rulers !== false), chk('view.showGrid', () => !!this.store.doc.grid?.show), chk('view.isoGrid', () => !!this.store.doc.grid?.show && this.store.doc.grid.type === 'iso'), 'view.gridSettings', chk('view.pixelGrid', () => ed.showPixelGrid), chk('view.guides', () => sn.guides),
        { label: 'Perspective Grid', sub: [chk('view.perspGrid', () => !!this.store.doc.perspective?.show), null, chk('view.persp1', () => this.store.doc.perspective?.mode === 1), chk('view.persp2', () => this.store.doc.perspective?.mode === 2), chk('view.persp3', () => this.store.doc.perspective?.mode === 3), null, chk('view.perspLock', () => !!this.store.doc.perspective?.locked), 'tool.perspgrid', null, 'object.perspAttach', 'object.perspRelease', 'object.perspExpand'] }, null,
        chk('view.snapping', () => sn.enabled), chk('view.smartGuides', () => sn.smart), chk('view.pointSnap', () => sn.point), chk('view.grid', () => sn.grid), chk('view.pixelSnap', () => sn.pixel)]],
      ['Extensions', [{ label: 'Offsets', sub: ['ext.dynamicOffset', 'ext.linkedOffset'] }, { label: 'Pixelate', sub: ['effect.colorHalftone'] }, null, 'ext.traceBitmap', null, { label: 'Generate from Path', sub: ['ext.fillBetween'] }, { label: '3D', sub: ['ext.import3d'] }, { label: 'Text', sub: ['ext.lorem'] }, { label: 'Color', sub: ['ext.hueChanger', 'ext.paletteFromArt', 'ext.cmyk'] }, { label: 'Stylize', sub: ['ext.stickerOutline', 'ext.longShadow'] }, { label: 'Roblox', sub: ['ext.iconBoxes', 'ext.nineSlice', 'ext.spriteSheet', 'ext.radial'] }, null, { label: 'Custom', get sub() { return customMenu(); } }]],
      ['Window', [
        { label: 'Workspace', sub: [...host().workspaces().map((n) => ({ label: n, run: () => host().switchWorkspace(n), check: () => host().current === n })), null,
          { label: 'Reset Workspace', run: () => host().resetWorkspace() }, { label: 'New Workspace…', run: () => host().newWorkspaceDialog() }, { label: 'Manage Workspaces…', run: () => host().manageDialog() }] },
        null, 'window.nextDoc', 'window.prevDoc', null,
        ...Object.keys(this.panels).map(checkPanel), null,
        { label: 'Control', run: () => host().setFlag('controlBar', !host().layout.controlBar), check: () => host().layout.controlBar },
        { label: 'Contextual Task Bar', run: () => host().setFlag('taskBar', !host().layout.taskBar), check: () => host().layout.taskBar },
        { label: 'Commands Bar', run: () => host().setFlag('commandBar', host().layout.commandBar === false), check: () => host().layout.commandBar !== false },
        { label: 'Swatch Bar', run: () => host().setFlag('swatchBar', host().layout.swatchBar === false), check: () => host().layout.swatchBar !== false },
        ...([1, 2, 3] as ToolColumns[]).map((n) => ({ label: `Tools: ${COLUMN_NAMES[n]}`, run: () => host().setTools({ toolsColumns: n }), check: () => host().toolsColumns() === n })),
        { label: 'Reset Tools Panel', run: () => this.toolbox.resetLayout() }, null,
        { label: 'Theme…', run: () => preferencesDialog(this.keys, () => this.keysChanged(), 'interface') }, { label: 'Keyboard shortcuts…', run: () => preferencesDialog(this.keys, () => this.keysChanged(), 'keyboard') }]],
      ['Help', ['view.palette', 'view.quickActions', 'help.shortcuts', 'help.start', null, 'help.updates', 'help.about']],
    ];
  }

  // ───────────── layout ─────────────
  private layout() {
    const ed = this.editor;
    this.host = new PanelHost(Object.entries(this.panels).map(([id, p]) => ({ id, ...p })));
    windowHost.host = this.host;
    previewStore.get = () => this.store;
    const menubar = new MenuBar(this.keys, this.menus(), this.menuIcons());
    // Home (the start page) sits at the very start of the menu bar, before File.
    const homeBtn = h('button', { class: 'mb-home', title: 'Home: new document, open, recent files' }, svgIcon(ICONS.home, 14));
    homeBtn.onclick = () => this.docs.showHome();
    homeBtn.oncontextmenu = (e) => { e.preventDefault(); this.docs.stripMenu(e.clientX, e.clientY); };
    this.control = new ControlBar(ed);
    this.control.onOpenPanel = (id) => this.openPanel(id);
    this.control.onDocSetup = () => this.documentSetup();
    this.control.onPrefs = () => preferencesDialog(this.keys, () => this.keysChanged());
    this.control.keys = this.keys;
    ed.hooks.nodeSelection = () => this.control.nodeSelectionChanged();
    queueMicrotask(() => this.control.schedule());
    applyUIScale();
    applyStatusHeight();
    this.toolbox = new Toolbox(ed, this.keys);
    this.toolbox.onColumns = (n) => this.host.setTools({ toolsColumns: n });
    this.status = h('span', { class: 'status-text' });
    this.coords = h('span', { class: 'coords' });
    this.toolLabel = h('span', { class: 'status-tool' });
    this.engineBadge = h('span', { class: 'badge', title: 'Geometry engine' }, 'JS');
    // The zoom box (status bar): a NumberBox with the fit commands and zoom levels under its ▾.
    this.zoomNB = new NumberBox({
      title: 'Zoom — type a percentage, drag sideways, or pick under ▾', get: () => Math.round(this.editor.viewport.zoom * 1000) / 10, set: (v, f) => { if (f && v > 0) this.zoomTo(v / 100); },
      min: 1, max: 25600, suffix: '%', cls: 'zoom-box', prop: null, live: false, decimals: 1, step: 5, width: 84,
      presets: [{ label: 'Fit page', icon: 'zoomPage', run: () => this.keys.run('view.zoomPage') }, { label: 'Fit drawing', icon: 'zoomDrawing', run: () => this.keys.run('view.zoomDrawing') },
        { label: 'Fit selection', icon: 'zoomSel', run: () => this.keys.run('view.zoomSelection') }, null, 25, 50, 75, 100, 150, 200, 400, 800, 1600],
    });
    this.statusBar = new StatusBar(ed, this.keys, { rotation: { get: () => this.canvas.rotation, set: (v, snap) => this.canvas.setRotation(v, snap) }, artboards: () => allArtboards(this.store.doc), focusArtboard: (id) => this.canvas.fitArtboard(id), zoom: this.zoomNB.el, desk: this.deskButton(), tool: this.toolLabel, hint: this.status, cursor: this.coords, engine: this.engineBadge, dirty: () => this.docs.isDirty(), zoomTo: (z) => this.zoomTo(z) });
    this.canvas.onView = () => this.statusBar.refresh();
    const statusbar = this.statusBar.el;
    const files: FilesHooks = {
      recent: () => listRecents(),
      openRecent: (r) => void this.openRecent(r),
      removeRecent: (r) => void removeRecent(r.id),
      isOpen: (r) => this.docs.findOpen({ uid: r.id, path: r.path }) >= 0,
      projects: () => listProjects(),
      openProject: async (name) => { try { this.openDoc(await loadProject(name)); toast(`Opened ${name}`); } catch (e) { toast(String(e), 'error'); } },
      openFile: () => void this.openDialog(),
    };
    provideFiles(files);
    this.home = new StartPage({
      files: { ...files, inPage: true },
      nextName: () => `Untitled-${this.untitled}`,
      lastDoc: () => PREFS.lastDoc ?? {},
      create: (spec) => this.createDocument(spec),
    });
    const center = h('div', { class: 'center' }, this.host.top, this.docs.el, this.home.el, this.canvas.el, this.host.bottom);
    this.toolsWrap = movableBar('tools', this.toolbox.el,
      (at, pos, slot) => this.host.setTools(at === 'float' ? { toolsAt: 'float', toolsPos: pos } : { toolsAt: (slot ?? 0) <= 1 ? 'left' : 'right', toolsSlot: (slot ?? 0) as ToolsSlot }),
      (x, y) => toolsZone(this.mainRow, x, y));
    this.commandBar = new CommandBar(this.keys, this.menuIcons());
    this.commandBar.onHide = () => this.host.setFlag('commandBar', false);
    // The snapping magnet and its options sit on the Commands bar; the tool controls bar keeps them only while the
    // Commands bar is hidden or they were taken off it.
    this.commandBar.special['view.snapControls'] = () => this.control.snapControl();
    this.control.onSnap = () => this.commandBar.render();
    this.commandBar.onChange = () => this.control.schedule();
    this.commandBar.render();
    this.control.schedule();
    this.controlWrap = movableBar('control', this.control.el, (at, pos, slot) => this.dropBar('control', at, pos, slot), (_x, y) => barZone(this.mainRow.main, { top: this.barsTop, bottom: this.barsBottom }, this.barWrap('control'), y));
    this.commandsWrap = movableBar('commands', this.commandBar.el, (at, pos, slot) => this.dropBar('commands', at, pos, slot), (_x, y) => barZone(this.mainRow.main, { top: this.barsTop, bottom: this.barsBottom }, this.barWrap('commands'), y));
    this.barsTop = h('div', { class: 'bar-dock top' });
    this.barsBottom = h('div', { class: 'bar-dock bottom' });
    this.swatchBar = new SwatchBar(ed);
    this.swatchWrap = movableBar('swatch', this.swatchBar.el, (at, pos, slot) => this.dropBar('swatch', at, pos, slot), (_x, y) => barZone(this.mainRow.main, { top: this.barsTop, bottom: this.barsBottom }, this.barWrap('swatch'), y));
    this.stripWrap = movableBar('strip', this.host.strip,
      (at, pos, slot) => this.host.setStrip(at === 'float' ? { stripAt: 'float', stripPos: pos } : { stripAt: 'dock', stripSlot: (slot ?? 2) as ToolsSlot }),
      (x, y) => stripZone(this.mainRow, x, y));
    const menuRow = h('div', { class: 'menubar-row' }, homeBtn, menubar.el, h('div', { class: 'spacer' }), this.updates.el, this.host.switcher());
    this.root.append(this.appEl = h('div', { class: 'app' },
      menuRow,
      this.barsTop,
      h('div', { class: 'main' }, this.toolsWrap, this.host.left, center, this.stripWrap, this.host.right),
      this.barsBottom,
      statusbar), this.host.layer);
    window.addEventListener('vf-bar-sizes', () => this.applyBarSizes());
    this.taskbar = new TaskBar(ed, this.keys, this.canvas.el);
    this.taskbar.icons = this.menuIcons();
    this.taskbar.build();
    this.taskbar.onHide = () => this.host.setFlag('taskBar', false);
    this.canvas.afterRender.push(() => this.taskbar.place());
    this.pagebar = new PageBar(ed, this.canvas.el);
    this.canvas.afterRender.push(() => this.pagebar.place());
    this.canvas.onCursor = (w: Vec) => { const u = this.editor.unit, f = UNITS[u], r = (v: number) => (u === 'px' ? Math.round(v) : Math.round((v / f) * 100) / 100); this.coords.textContent = `X: ${r(w.x)} ${u}   Y: ${r(w.y)} ${u}`; };
    this.canvas.onContextMenu = (pi, x, y) => this.canvasMenu(pi.world, x, y);
    this.host.onLayout = (l) => this.applyLayout(l);
    this.applyLayout(this.host.layout);
  }

  /** "Make a swatch": pin the object's fill, stroke or gradient (whichever of them is one) into the swatch bar. */
  private makeSwatchMenu(id: string): CtxItem {
    const ed = this.editor, st = this.store.get(id)?.style;
    const fill = st?.fill, stroke = st?.stroke;
    const grad = fill && isGradient(fill) ? fill : stroke && isGradient(stroke) ? stroke : null;
    const make = (p: Paint | undefined, what: string) => () => {
      if (!p || p.type === 'none') return;
      const r = makeSwatch(ed, p);
      toast(r.pinned ? `${what} saved as a swatch and pinned to the swatch bar` : `${what} saved as a swatch (the bar already holds ${MAX_PINS} pinned)`);
    };
    return { label: 'Make a swatch', icon: 'swatches', sub: [
      { label: 'Fill', icon: 'color', disabled: !fill || fill.type === 'none', run: make(fill, 'Fill') },
      { label: 'Stroke', icon: 'stroke', disabled: !stroke || stroke.type === 'none', run: make(stroke, 'Stroke') },
      { label: grad ? (grad.type === 'linear' ? 'Gradient (linear)' : 'Gradient (radial)') : 'Gradient', icon: 'gradient', disabled: !grad, run: make(grad ?? undefined, 'Gradient') },
    ] };
  }

  /** Right-click on the canvas: what applies to the object under the pointer (selected first, like Inkscape). */
  /** Object › Intertwine › Edit (and where Make leaves you): the Intertwine tool, for the selected group. */
  private editIntertwine() {
    const s = this.store, ed = this.editor, g = selectedIntertwine(s);
    if (!g) { ed.status('Select an Intertwine group first'); return; }
    s.setSelection([g]);
    const t = ed.tools.get('intertwine') as IntertwineTool;
    if (ed.tool.id !== 'intertwine') t.prev = ed.tool.id;
    ed.setTool('intertwine');
  }

  private canvasMenu(world: Vec, x: number, y: number) {
    const s = this.store, ed = this.editor;
    // The Intertwine tool: where three or more objects overlap, the order of the one nearest the pointer.
    if (ed.tool.id === 'intertwine') { const items = (ed.tool as IntertwineTool).contextItems(world); if (items) { contextMenu(x, y, items, this.keys, this.menuIcons()); return; } }
    const hit = ed.hit(world);
    if (hit && !s.selection.includes(hit)) s.setSelection([hit]);
    if (!hit && s.selection.length && !(selectionBounds(s) && this.inside(world))) s.setSelection([]);
    const ids = cmd.topLevelSelection(s);
    const zoom: CtxItem = { label: 'Zoom', icon: 'zoomT', sub: ['view.zoomIn', 'view.zoomOut', 'view.zoom100', 'view.zoomSelection', 'view.zoomDrawing', 'view.zoomPage'] };
    const items: CtxItem[] = !ids.length ? [
      'edit.undo', 'edit.redo', null, 'edit.paste', 'edit.pasteInPlace', null, 'select.all', 'select.allLayers', null, zoom,
      { label: 'View', icon: 'outline', sub: ['view.outline', 'view.pixelGrid', 'view.showGrid', 'view.rulers', 'view.guides', 'view.snapping'] }, null,
      this.panelsItem(ids),
    ] : this.objectItems(ids);
    contextMenu(x, y, items, this.keys, this.menuIcons());
  }
  /** The panels that edit what's under the pointer (Inkscape keeps these as loose items; here they're one submenu). */
  private panelsItem(ids: string[]): CtxItem {
    return { label: 'Panels', icon: 'properties', sub: [
      { label: 'Layers and Objects…', icon: 'layers', run: () => this.openPanel('layers') },
      ...(ids.length ? [
        { label: 'Object Properties…', icon: 'properties' as const, run: () => this.openPanel('properties') },
        { label: 'Fill and Stroke…', icon: 'color' as const, run: () => this.openPanel('color') },
        'panel.effects',
      ] : []),
      'file.docProps',
    ] };
  }

  /** What the right-click menu offers for the selected objects: the canvas shows it, and so does a row in the Layers panel. */
  private objectItems(ids: string[]): CtxItem[] {
    const s = this.store, n = ids.length === 1 ? s.get(ids[0]) : null;
    // Layers for Move to Layer (layers are never nested), top layer first.
    const layers: CtxItem[] = [];
    for (const id of [...s.doc.root].reverse()) {
      const L = s.get(id);
      if (L?.type !== 'layer') continue;
      layers.push({ label: L.name, icon: 'layers', swatch: L.tag, disabled: L.locked || ids.every((i) => s.get(i)?.parent === id), run: () => { for (const i of cmd.byPaintOrder(s, ids)) s.move(i, id); s.activeLayer = id; s.commit('Move to layer'); } });
    }
    const clipped = n && n.type === 'group' && n.clip;
    return [
      // Grouped like the menu bar: the clipboard, then selecting, structure, visibility, the arrange family, and the
      // panels and saving at the end; every list of related commands is a submenu (Order, Select Same, Panels…).
      { head: ids.length === 1 && n ? `${n.name}` : `${ids.length} objects` },
      'object.goTo', null,
      'edit.cut', 'edit.copy', 'edit.paste', 'edit.pasteStyle',
      { label: 'Paste Special', icon: 'paste', sub: ['edit.pasteInPlace', 'edit.pasteEffects'] },
      'edit.duplicate', n?.type === 'clone' ? { label: 'Clone', icon: 'duplicate', sub: ['edit.unlinkClone', 'edit.selectOriginal', 'edit.clone'] } : 'edit.clone', 'edit.delete', null,
      { label: 'Select Same', icon: 'select', sub: SAME_MENU },
      { label: 'Move to Layer', icon: 'layers', sub: layers.length ? layers : [{ label: 'No layers', disabled: true }] }, null,
      'object.group', ...(n && (n.type === 'group' || n.type === 'boolean' || n.type === 'radial') ? ['object.ungroup', { label: `Enter group “${n.name}”`, icon: 'group' as const, run: () => { s.scope = n.id; s.setSelection([]); } }] : []),
      { label: 'Clip and Mask', icon: 'clipMask', sub: [clipped === 'clip' ? 'object.clipRelease' : 'object.clipSet', clipped === 'mask' ? 'object.maskRelease' : 'object.maskSet'] }, null,
      { label: 'Hide Selected Objects', icon: 'eyeOff', run: () => this.keys.run('object.hide') },
      { label: 'Lock Selected Objects', icon: 'lock', run: () => this.keys.run('object.lock') }, null,
      { label: 'Order', icon: 'layers', sub: ['object.top', 'object.raise', 'object.lower', 'object.bottom'] }, ...(ids.length > 1 ? ['object.arrange'] : []),
      { label: 'Align', icon: 'align', sub: ['align.left', 'align.hcenter', 'align.right', null, 'align.top', 'align.vcenter', 'align.bottom'] },
      { label: 'Transform', icon: 'transform', sub: ['object.flipH', 'object.flipV', null, 'object.rotCW', 'object.rotCCW', 'object.rot90CW', 'object.rot90CCW', null, 'edit.repeatTransform'] },
      { label: 'Path', icon: 'union', sub: ['path.toPath', 'path.strokeToPath', 'path.cleanUp', null, 'path.union', 'path.difference', 'path.intersection', 'path.exclusion', 'path.division', 'path.cutPath', null, 'path.combine', 'path.breakApart', 'path.splitPath', 'path.fracture', 'path.flatten', null, 'path.inset', 'path.outset', 'path.simplify', 'path.reverse'] }, 'path.cleanUp', null,
      { label: 'Pattern', icon: 'pattern', sub: ['object.toPattern', 'object.patternToObjects'] },
      { label: 'Intertwine', icon: 'intertwine', sub: ['object.intertwineMake', 'object.intertwineEdit', 'object.intertwineRelease'] },
      { label: 'Save As', icon: 'library', sub: [this.makeSwatchMenu(n ? n.id : ids[0]), 'object.saveToLibrary', 'object.toSymbol', 'object.toMarker'] },
      this.panelsItem(ids),
    ];
  }


  /** Right-click on an object's row in the Layers panel: the canvas menu for the selected objects (a clone also gets Unlink Clone on top). */
  private layerObjectMenu(x: number, y: number): boolean {
    const s = this.store, ids = cmd.topLevelSelection(s);
    if (!ids.length) return false;
    const items = this.objectItems(ids);
    if (ids.some((id) => s.get(id)?.type === 'clone')) items.splice(1, 0, 'edit.unlinkClone', null);
    contextMenu(x, y, items, this.keys, this.menuIcons());
    return true;
  }
  private inside(w: Vec) { const b = selectionBounds(this.store); return !!b && w.x >= b.x && w.x <= b.x + b.w && w.y >= b.y && w.y <= b.y + b.h; }

  /** Status bar: the canvas desk around the page (theme gray, Inkscape's checkerboard, or any color). */
  private deskButton() {
    type Desk = NonNullable<typeof PREFS.desk>;
    const cur = (): Desk => deskOf(this.store.doc);
    // A document with its own canvas background (Properties › Checkerboard) keeps it: the change goes there.
    const set = (mode: Desk['mode'], color = cur().color) => { if (this.store.doc.desk) { this.store.doc.desk = { mode, color }; this.store.emit('change'); this.store.commit('Canvas background'); } else setPrefs({ desk: { mode, color } }); dd.sync(); this.editor.requestRender(); };
    const names: Record<Desk['mode'], string> = { theme: 'Theme', checker: 'Checkerboard', color: 'Color' };
    // The same kind of list as the focused artboard: pick the desk around the page.
    const dd = new DropButton({
      cls: 'desk-btn', minWidth: 190, title: 'Canvas background — the desk around the page',
      icon: () => h('i', { class: `desk-sw ${cur().mode}`, style: { background: cur().mode === 'color' ? cur().color : '' } }),
      label: () => names[cur().mode],
      value: () => cur().mode,
      items: () => [{ label: 'Canvas background', group: true },
        { value: 'theme', label: 'Theme gray', swatch: 'var(--pasteboard)' },
        { value: 'checker', label: 'Checkerboard', swatch: 'repeating-conic-gradient(#3d3d3d 0 25%, #4a4a4a 0 50%) 0 0 / 6px 6px' },
        { value: 'color', label: 'Color…', swatch: cur().color }],
      pick: (v) => {
        if (v !== 'color') { set(v as Desk['mode']); return; }
        set('color');
        openColorPopup(dd.el, colorHost('Desk color', () => ({ color: cur().color, alpha: 1 }), (c) => set('color', c)));
      },
    });
    return dd.el;
  }

  private updates = updateNotice({
    app: 'VectorForge', version: __APP_VERSION__, get: () => (native() ? PREFS : { ...PREFS, updateCheck: false }), set: setPrefs, toast,
    open: async (url) => { const n = native(); if (n) await n.os.open(url); else window.open(url, '_blank', 'noopener'); return true; },
  });
  private get mainRow() { return { main: this.appEl.querySelector('.main') as HTMLElement, left: this.host.left, strip: this.stripWrap }; }

  /** The top and bottom bars, in their order. */
  private barOrder(): BarKey[] { const o = (this.host.layout.barsOrder ?? []).filter((k) => ['commands', 'control', 'swatch'].includes(k)); for (const k of ['commands', 'control', 'swatch'] as BarKey[]) if (!o.includes(k)) o.push(k); return o; }
  private barAt(k: BarKey, l = this.host.layout) { return k === 'commands' ? l.commandsAt ?? 'top' : k === 'control' ? l.controlAt ?? 'top' : l.swatchAt ?? 'bottom'; }
  private barWrap(k: BarKey) { return k === 'commands' ? this.commandsWrap : k === 'control' ? this.controlWrap : this.swatchWrap; }

  /** Put a top/bottom bar where it was dropped (slot = its place among the bars docked there). */
  private dropBar(kind: BarKey, at: BarPlace, pos: { x: number; y: number }, slot?: number) {
    const L = this.host.layout;
    const where = (at === 'left' || at === 'right' ? 'float' : at) as 'top' | 'bottom' | 'float';
    const order = this.barOrder().filter((k) => k !== kind);
    if (where !== 'float') {
      const same = order.filter((k) => this.barAt(k) === where && !this.barWrap(k).hidden);
      const before = same[slot ?? same.length];
      const i = before ? order.indexOf(before) : same.length ? order.indexOf(same[same.length - 1]) + 1 : order.length;
      order.splice(i, 0, kind);
    } else order.push(kind);
    L.barsOrder = order;
    if (kind === 'commands') { L.commandsAt = where; L.commandsPos = pos; this.host.setFlag('commandBar', true); }
    else if (kind === 'control') { L.controlAt = where; L.controlPos = pos; this.host.setFlag('controlBar', true); }
    else { L.swatchAt = where; L.swatchPos = pos; this.host.setFlag('swatchBar', true); }
  }

  /** Workspace flags: control bar, task bar, tool columns. */
  private applyLayout(l: Layout) {
    this.controlWrap.hidden = !l.controlBar;
    this.swatchWrap.hidden = l.swatchBar === false;
    placeBar(this.stripWrap, l.stripAt === 'float' ? 'float' : 'left', l.stripPos);
    this.stripWrap.dataset.slot = String(l.stripSlot ?? 2);
    this.stripWrap.dataset.at = l.stripAt === 'float' ? 'float' : (l.stripSlot ?? 2) <= 1 ? 'left' : 'right';
    this.stripWrap.hidden = !l.strip.length;
    placeBar(this.toolsWrap, l.toolsAt === 'float' ? 'float' : 'left', l.toolsPos);
    const slot = this.host.toolsSlot();
    this.toolsWrap.dataset.slot = String(slot);
    this.toolsWrap.dataset.at = l.toolsAt === 'float' ? 'float' : slot <= 1 ? 'left' : 'right';
    // The commands bar and the tool controls are separate bars: each docks at the top, the bottom or floats.
    // The commands bar, the tool controls and the swatch bar each dock at the top or the bottom (in the workspace's
    // order) or float.
    const posOf = { commands: l.commandsPos, control: l.controlPos, swatch: l.swatchPos };
    for (const k of this.barOrder()) {
      const w = this.barWrap(k), at = this.barAt(k, l);
      placeBar(w, at, posOf[k]);
      (at === 'bottom' ? this.barsBottom : this.barsTop).append(w);
    }
    this.commandsWrap.hidden = l.commandBar === false;
    this.control.schedule();
    this.applyBarSizes();
    this.taskbar.enabled = l.taskBar;
    this.pagebar.enabled = l.taskBar;
    this.taskbar.place();
    this.toolbox.setColumns(this.host.toolsColumns());
  }

  private updateZoomField() {
    const z = Math.round(this.editor.viewport.zoom * 100);
    void z; this.zoomNB.sync();
    this.docs.label();
  }

  private bindStore() {
    const s = this.store;
    s.on('tool', (id) => { this.toolLabel.textContent = TOOL_META[id as ToolId]?.name ?? ''; });
    s.on('status', (m) => { this.status.textContent = String(m ?? ''); });
    s.on('notice', (m) => toast(String(m ?? '')));
    s.on('view', () => this.updateZoomField());
    s.on('selection', () => syncRangesSoon());
    for (const ev of ['selection', 'history', 'load'] as const) s.on(ev, () => this.commandBar.refresh());
    s.onFrame('change', () => {
      syncRangesSoon();
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = window.setTimeout(() => this.autosave(), 800);
      document.title = `${s.doc.name} — ${BRAND.name}`;
    });
    s.on('load', (p) => {
      clearGeometryCache();
      this.editor.renderer.clearCaches();
      if (!(p as { switch?: boolean } | undefined)?.switch) this.canvas.fitArtboard();
      this.editor.unit = s.doc.unit ?? PREFS.unit ?? 'px';
      document.title = `${s.doc.name} — ${BRAND.name}`;
      this.followLinkedFiles();
    });
    this.docs.onSwitched = () => { this.updateZoomField(); this.autosave(); if (this.docs.count && !this.docs.home) setTimeout(() => void this.noteActiveRecent(), 300); };
    s.on('history', () => {
      if (s.doc.uid) this.lastEdit.set(s.doc.uid, Date.now());
      clearTimeout(this.recentTimer);
      this.recentTimer = window.setTimeout(() => void this.noteActiveRecent(), 4000);
    });
    this.docs.onLeave = () => { clearTimeout(this.recentTimer); if (!this.docs.discarding) void this.noteActiveRecent(); };
    this.docs.saveActive = async () => { await this.save(); return !this.docs.activeDirty(); };
    this.docs.onDiscard = (uid) => { clearTimeout(this.recentTimer); void forgetChanges(uid); this.autosave(); };
    this.docs.onHome = (shown) => {
      document.querySelector('.mb-home')?.classList.toggle('active', shown);
      document.body.classList.toggle('vf-home', shown);
      if (shown) void this.home.show(); else this.home.hide();
      // Every document closed: remember it at once (in the session, and in the settings for builds without app
      // storage), so the next start is Home again and no new document turns up.
      if (shown && !this.docs.count) { setPrefs({ allClosed: true }); this.autosave(); }
      else if (!shown && PREFS.allClosed) setPrefs({ allClosed: false });
      document.title = shown ? `Home — ${BRAND.name}` : `${s.doc.name} — ${BRAND.name}`;
      if (!shown) requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); this.editor.requestRender(); });
    };
    this.docs.onNew = () => this.newDocument();
    this.docs.onOpen = () => void this.openDialog();
    this.docs.recent = () => listRecents().map((r) => ({ label: r.name, run: () => void this.openRecent(r) }));
    this.docs.blank = () => this.blankDoc();
    window.addEventListener('beforeunload', () => { void this.autosave(); });
    // The desktop window waits for this before it closes.
    onClose(async () => { if (this.docs.count) await this.noteActiveRecent(); await this.autosave(); });
    // Canvas zoom/pan changes come from many places: poll cheaply each frame for the zoom field.
    let lastZ = 0;
    const tick = () => { const z = this.editor.viewport.zoom; if (z !== lastZ) { lastZ = z; this.updateZoomField(); } requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }

  private saving: Promise<unknown> = Promise.resolve();
  private autosave(): Promise<unknown> {
    clearTimeout(this.autosaveTimer);
    // Unloaded tabs hand over their document text as it is (no unpacking). One write at a time, in order.
    const index = this.docs.index, docs = this.docs.docsJSON();
    return (this.saving = this.saving.then(() => saveSessionText(index, docs)).catch((e) => console.warn('autosave', e)));
  }

  private async boot() {
    const session = await loadSession().catch(() => null);
    if (session && !session.docs.length) {
      // Everything was closed last time: Home, with an empty document kept out of sight.
      this.store.load(this.blankDoc());
      this.docs.showHome();
    } else if (session) {
      for (const d of session.docs) this.docs.open(d);
      this.docs.switchTo(session.active);
      this.untitled = session.docs.length + 1;
    } else {
      const saved = await loadAutosave().catch(() => null);
      if (PREFS.allClosed) { this.store.load(this.blankDoc()); this.docs.showHome(); }
      else if (saved) this.docs.open(saved);
      else if (PREFS.template) { this.untitled = 1; this.docs.open(this.blankDoc()); }
      else { this.docs.open(createDocument('Untitled-1')); this.untitled = 2; this.seedDocument(); }
    }
    // The exe: files it was started with (Explorer's Open with / double-click), and files sent to it while it runs.
    if (native()) {
      const openNative = async (path: string) => { const f = await readPath(path).catch(() => null); if (f) await this.openPath(f, path); else toast(`Couldn’t open ${path}`, 'error'); };
      for (const p of launchFiles()) await openNative(p);
      listen(openNative);
      if (!PREFS.svgAppAsked) { setPrefs({ svgAppAsked: true }); askYesNo('SVG files', 'Open SVG files with VectorForge? Windows then lets you make it the default app for .svg (you can also do this later from File › Open SVG Files with VectorForge…).', 'Yes', () => void this.makeSvgApp()); }
    }
    const lq = (window as unknown as { launchQueue?: { setConsumer(cb: (p: { files: FileSystemFileHandle[] }) => void): void } }).launchQueue;
    lq?.setConsumer(async (params) => { for (const fh of params.files) await this.openFile(await fh.getFile()); });
    import('../io/png-export').then((m) => { this.rasterize = m.rasterize; }).catch(() => {});
    const eng = await loadWasmEngine();
    this.engineBadge.textContent = eng.name === 'wasm' ? 'WASM' : 'JS';
    this.engineBadge.classList.toggle('wasm', eng.name === 'wasm');
    this.engineBadge.title = eng.name === 'wasm' ? 'Rust/WASM geometry engine active' : 'JS geometry engine (run `npm run wasm` to build the Rust engine)';
    this.store.emit('status', `Ready — ${this.keys.presetName()} keys · Shift+/ for quick search`);
    if (PREFS.startScreen !== false) this.startScreen();
    this.editor.requestRender();
    void listRecents;
  }

  private blankDoc(spec?: Partial<DocSpec>): VDocument {
    // Inkscape 1.4: a new empty document starts from the default template when there is one.
    if (PREFS.template && (spec?.template ?? !spec?.width)) {
      try {
        const t = parseDoc(PREFS.template);
        t.name = spec?.name ?? `Untitled-${this.untitled++}`;
        delete t.filePath; delete t.snapshots;
        if (spec?.width) { t.width = spec.width; t.height = spec.height ?? t.height; }
        return t;
      } catch { /* a broken template: start blank */ }
    }
    const d = createDocument(spec?.name ?? `Untitled-${this.untitled++}`);
    const last = PREFS.lastDoc;
    d.width = spec?.width ?? last?.width ?? d.width;
    d.height = spec?.height ?? last?.height ?? d.height;
    d.background = spec?.background ?? last?.background ?? d.background;
    if (spec?.unit) d.unit = spec.unit;
    return d;
  }

  /** Help › Start Screen and the Home tab (also when the app opens, unless turned off there). */
  startScreen() { this.docs.showHome(); }


  /** Open a file from the Home tab: its tab if it's open, else its file, else the copy kept with the recents. */
  /** File › Open SVG Files with VectorForge: register the file types, then Windows' Default apps page to confirm. */
  private async makeSvgApp() {
    if (!native()) { toast('This works in the installed program (VectorForge.exe), not in a browser tab.'); return; }
    const ok = await native()!.types.register(true).catch(() => false);
    toast(ok ? 'VectorForge is now offered for SVG files. In the Settings page that opened, set it as the default for .svg (or right-click an SVG › Open with › VectorForge › Always).' : 'Couldn’t register VectorForge for SVG files.', ok ? 'info' : 'error');
  }

  private async openRecent(r: RecentDoc) {
    const i = this.docs.findOpen({ uid: r.id, path: r.path });
    if (i >= 0) { this.docs.reveal(i); return; }
    if (r.path && native()) { const f = await readPath(r.path).catch(() => null); if (f) { await this.openPath(f, r.path); return; } }
    const d = await loadRecent(r.id);
    if (d) { this.docs.open(d); return; }
    askYesNo('Recent file', `“${r.name}” can’t be found any more. Remove it from the recent files?`, 'Remove', () => void removeRecent(r.id));
  }

  /** Note the active document in Recents (with a fresh thumbnail). Untouched empty documents aren't noted. */
  private noteActiveRecent() {
    if (!this.docs.count) return;
    const d = this.store.doc;
    if (!d.uid || (this.docs.activeIsPristine() && !d.filePath)) return;
    // Drawn right now: the document may be swapped out right after (closing, switching tabs).
    let thumb = '';
    try {
      const out = this.rasterize?.(this.editor, { scale: Math.min(1, 240 / Math.max(d.width, d.height)), bleed: false, background: true });
      thumb = out ? out.canvas.toDataURL('image/png') : '';
    } catch { /* keep the old picture */ }
    const prev = listRecents().find((x) => x.id === d.uid);
    return noteRecent(d, thumb, this.lastEdit.get(d.uid) ?? prev?.edited ?? Date.now(), !this.docs.activeDirty());
  }
  /** The PNG renderer, loaded once at start (thumbnails must be drawn at once, not after a module loads). */
  private rasterize: typeof import('../io/png-export').rasterize | null = null;

  /** File › New and the "+" tab: the New Document dialog, then a new tab. */
  private newDocument() {
    const last = PREFS.lastDoc ?? { width: 512, height: 512, background: { color: '#ffffff', alpha: 0 } };
    documentDialog('new', { name: `Untitled-${this.untitled}`, ...last }, (spec) => this.createDocument(spec));
  }
  /** A new document from the New Document view (the dialog or the Home tab). */
  private createDocument(spec: DocSpecX) {
    setPrefs({ lastDoc: { width: spec.width, height: spec.height, background: spec.background } });
    if (spec.name === `Untitled-${this.untitled}`) this.untitled++;
    const d = this.blankDoc(spec);
    if (!spec.template) {
      d.unit = spec.unit; d.bleed = spec.bleed; d.colorMode = spec.colorMode; d.ppi = spec.ppi;
    }
    // Seamless is the window's choice even when the document starts from the default template.
    d.seamless = spec.seamless || undefined;
    this.docs.open(d);
    if (spec.unit) this.editor.unit = spec.unit;
    this.applyPreviewMode(spec.preview);
  }


  private documentSetup() {
    const s = this.store, d = s.doc;
    documentDialog('setup', { name: d.name, width: d.width, height: d.height, background: { ...d.background }, unit: d.unit ?? this.editor.unit, bleed: d.bleed ? { ...d.bleed } : undefined, colorMode: d.colorMode, ppi: d.ppi, seamless: d.seamless, preview: this.editor.outlineMode ? 'outline' : this.editor.showPixelGrid ? 'pixel' : 'default' }, (spec) => {
      d.name = spec.name; d.width = spec.width; d.height = spec.height; d.background = spec.background;
      d.bleed = spec.bleed; d.colorMode = spec.colorMode; d.ppi = spec.ppi; d.seamless = spec.seamless || undefined;
      this.applyPreviewMode(spec.preview);
      if (spec.unit) { d.unit = spec.unit; this.editor.unit = spec.unit; }
      s.emit('change'); s.commit('Document setup');
      this.docs.render();
    }, { title: 'Grid and Checkerboard', make: () => { const checks = h('div'); const draw = () => checks.replaceChildren(docChecks(this.editor, draw)); draw(); return h('div', { class: 'gset' }, docGridSettings(this.editor), h('div', { class: 'ndx-h' }, 'CHECKERBOARD'), checks); } });
  }

  /** Preferences › Interface: how big the commands bar and the tool controls are. */
  applyBarSizes() {
    const z = PREFS.barSizes ?? {};
    this.commandsWrap.style.zoom = String(Math.max(0.8, Math.min(1.6, z.commands ?? 1)));
    this.controlWrap.style.zoom = String(Math.max(0.8, Math.min(1.6, z.control ?? 1)));
  }

  /** Preview Mode from the document window: Default, Pixel (pixel grid) or Outline. */
  private applyPreviewMode(m?: 'default' | 'pixel' | 'outline') {
    if (!m) return;
    this.editor.outlineMode = m === 'outline';
    this.editor.showPixelGrid = m === 'pixel';
    this.store.emit('change');
  }

  /** A starter radial menu on a rounded panel so the canvas isn't empty on first launch. */
  private seedDocument() {
    const s = this.store;
    const bg = createNode({ type: 'rect', name: 'Panel', w: 400, h: 400, radius: [32, 32, 32, 32] });
    bg.transform = { ...bg.transform, x: 56, y: 56, pivotX: 200, pivotY: 200 };
    bg.style = { ...bg.style, fill: { type: 'linear', x1: 0, y1: 0, x2: 0, y2: 400, stops: [{ offset: 0, color: '#2a2f3a', alpha: 1 }, { offset: 1, color: '#161a21', alpha: 1 }] }, stroke: { type: 'solid', color: '#4c8dff', alpha: 0.6 }, strokeWidth: 2 };
    bg.slice = { enabled: false, left: 32, top: 32, right: 32, bottom: 32 };
    s.insert(bg, s.insertionParent());
    cmd.createRadial(s);
    s.setSelection([]);
    s.commit('Starter document');
    this.docs.markClean();
  }

  // ───────────── keyboard ─────────────
  private bindKeys() {
    const s = this.store, ed = this.editor;
    window.addEventListener('keydown', (e) => {
      if (isTyping(e) || document.querySelector('.modal-back')) return; // (only a start-up window has one now)
      // A shortcut is work elsewhere: a window's live preview comes off first (it never mixes into other edits).
      if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt' && e.key !== 'Meta') pausePreviews(e.target);
      // Delete over a guide or the mirror line (or right after clicking one) removes it, before the tool or the selection.
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey && !e.altKey && this.canvas.deleteHot()) { e.preventDefault(); return; }
      if (ed.tool.key?.(e)) { e.preventDefault(); return; }
      // Clipboard keys go through the browser's copy/cut/paste events.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && ['c', 'x', 'v'].includes(e.key.toLowerCase())) return;
      if (e.key === 'Escape') { e.preventDefault(); if (s.scope) { const prev = s.scope; s.scope = null; s.setSelection([prev]); } else s.setSelection([]); return; }
      if (this.keys.handle(e)) e.preventDefault();
    });
  }

  private rotateBy(deg: number) {
    const s = this.store, ids = cmd.topLevelSelection(s);
    if (ids[0]) { const w0 = s.worldMatrix(ids[0]); queueMicrotask(() => { if (s.get(ids[0])) this.editor.lastTransform = multiply(s.worldMatrix(ids[0]), invert(w0)); }); }
    if (ids.length === 1) s.update(ids[0], { transform: { rotation: s.get(ids[0])!.transform.rotation + deg } }, true);
    else { const b = selectionBounds(s, ids)!; const R = about(rotate(deg), { x: b.x + b.w / 2, y: b.y + b.h / 2 }); for (const id of ids) s.setWorldMatrix(id, multiply(R, s.worldMatrix(id))); }
    s.emit('change'); s.commit('Rotate');
  }

  /** Inkscape Ctrl+Alt+D: duplicate the selection and apply the last transform to the copies again. */
  private repeatTransform() {
    const s = this.store, M = this.editor.lastTransform;
    if (!M) return;
    const ids = cmd.duplicateIds(s, cmd.topLevelSelection(s));
    applyWorld(this.editor, ids, M, false);
    for (const id of ids) cmd.normalizeScale(s, id);
    s.setSelection(ids.filter((id) => s.get(id)));
    s.commit('Duplicate and transform');
  }

  private growBy(px: number) {
    const s = this.store, ids = cmd.topLevelSelection(s), b = selectionBounds(s, ids);
    if (!b || b.w <= 0 || b.h <= 0) return;
    const k = Math.max(0.01, (Math.max(b.w, b.h) + px) / Math.max(b.w, b.h));
    const M = about(scaleM(k, k), { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    scaleNodes(s, ids, M, scaleRules(this.editor));
    s.emit('change'); s.commit('Scale');
  }

  private cycle(dir: number) {
    const s = this.store, list = this.editor.selectableNodes();
    if (!list.length) return;
    const cur = s.selection.length ? list.indexOf(s.selection[s.selection.length - 1]) : -1;
    s.setSelection([list[(cur + dir + list.length) % list.length]]);
  }

  // ───────────── clipboard ─────────────
  private bindClipboard() {
    document.addEventListener('copy', (e) => { if (isTyping(e) || !this.store.selection.length) return; e.preventDefault(); const svg = this.copy(); e.clipboardData?.setData('text/plain', svg); e.clipboardData?.setData('image/svg+xml', svg); });
    document.addEventListener('cut', (e) => { if (isTyping(e) || !this.store.selection.length) return; e.preventDefault(); const svg = this.copy(); e.clipboardData?.setData('text/plain', svg); e.clipboardData?.setData('image/svg+xml', svg); cmd.deleteSelection(this.store); });
    document.addEventListener('paste', async (e) => {
      if (isTyping(e)) return;
      e.preventDefault();
      const dt = e.clipboardData;
      const files = Array.from(dt?.files ?? []);
      if (files.length) { for (const f of files) await this.openFile(f, true); return; }
      const text = drawingOn(dt);
      if (this.clipboard && text === this.clipboard.svg) { this.pasteInternal(false); return; }
      // Copied in VectorForge (this window or another, this document or another) or another app of the suite: the objects themselves, not
      // the SVG, so live corners, path effects, strokes and everything else come across unchanged.
      const bundle = extractBundle(text);
      if (bundle) { this.clipboard = this.clipFrom(bundle, text); this.pasteInternal(false); return; }
      if (/<svg[\s>]/i.test(text)) { await this.importSVGText(text, 'Pasted SVG'); return; }
      if (this.clipboard) this.pasteInternal(false);
    });
  }

  private copy(): string {
    const s = this.store;
    const ids = cmd.byPaintOrder(s, cmd.topLevelSelection(s));
    const nodes: VNode[] = [];
    const assets: Record<string, string> = {};
    for (const id of ids) for (const nid of [id, ...s.descendants(id)]) {
      const n = JSON.parse(JSON.stringify(s.get(nid))) as VNode;
      nodes.push(n);
      if (n.type === 'image') assets[n.asset] = s.doc.assets[n.asset];
      // Image fills (main and extra fills and strokes) keep their picture in the document's assets too.
      this.styleAssets(n.style, assets);
    }
    const bundle: NodeBundle = { nodes, roots: ids.map((id) => ({ id, world: [...s.worldMatrix(id)] })), assets, ...docExtras(s) };
    // The objects ride along inside the SVG, so a paste in another window or document gets them back exactly.
    const svg = embedBundle(this.svgCache?.(ids) ?? `<svg xmlns="http://www.w3.org/2000/svg"><!-- vectorforge:${uid('clip')} --></svg>`, bundle);
    this.clipboard = this.clipFrom(bundle, svg);
    // Number boxes: Ctrl+V pastes the copied object's matching property (Rotation gets `Rect.rotation`).
    noteCopied(s, ids, svg);
    toast(`Copied ${ids.length} object${ids.length > 1 ? 's' : ''}`);
    return svg;
  }

  /** Clipboard contents from copied objects: the objects, and the first one's look for Paste Style. */
  private clipFrom(b: NodeBundle, svg: string): ClipboardData {
    const firstId = b.roots[0]?.id, first = b.nodes.find((n) => n.id === firstId), clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
    return {
      ...b, svg,
      style: first ? clone(first.style) : undefined,
      // Warps are made from the source's own points: they mean nothing on another shape.
      effects: first?.effects?.filter((e) => !WARP_EFFECTS.has(e.kind)).map(clone),
      font: first?.type === 'text' ? { fontFamily: first.fontFamily, fontWeight: first.fontWeight, fontStyle: first.fontStyle, fontSize: first.fontSize, lineHeight: first.lineHeight, letterSpacing: first.letterSpacing } : undefined,
    };
  }

  /** Paste: at the pointer (Inkscape) or in place. */
  private pasteInternal(inPlace: boolean) {
    const c = this.clipboard, s = this.store;
    if (!c) return;
    // Centered on the mouse pointer (Inkscape) or the view center; in place keeps where they were.
    const p = this.canvas.pointer, vp = this.editor.viewport;
    const target = inPlace ? undefined : p.x || p.y ? vp.toWorld(p) : vp.toWorld({ x: vp.width / 2, y: vp.height / 2 });
    const created = placeNodes(s, c, target);
    s.setSelection(created);
    s.commit(inPlace ? 'Paste in place' : 'Paste');
  }

  /** Pictures used by a style's paints (main, extra fills, extra strokes), from this document's assets. */
  private styleAssets(st: Style, into: Record<string, string>) {
    const paints = [st.fill, st.stroke, ...(st.fills ?? []).map((f) => f.paint), ...(st.strokes ?? []).map((f) => f.paint)];
    for (const p of paints) if (p.type === 'image' && this.store.doc.assets[p.asset]) into[p.asset] = this.store.doc.assets[p.asset];
  }

  /**
   * Paste Style (Ctrl+Shift+V): the copied object's whole appearance replaces the selection's: every fill and stroke
   * with their effects, opacity, blend mode, blur, markers, halftone, plus its path effects (when it has any) and, from
   * text onto text, its font. Size, shape and corners stay. Paste Path Effects (Ctrl+7) pastes only the path effects.
   */
  private pasteStyle(only: 'all' | 'effects' = 'all') {
    const c = this.clipboard, s = this.store;
    if (!c?.style) return;
    const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
    // Pictures in image fills come along (pasting into another document).
    for (const [k, v] of Object.entries(c.assets)) if (!s.doc.assets[k]) s.doc.assets[k] = v;
    const ids = cmd.topLevelSelection(s);
    for (const id of ids) {
      const n = s.get(id);
      if (!n) continue;
      if (only === 'all') {
        // Replaced, not merged: nothing of the old appearance (an extra fill, a halftone…) is left behind.
        n.style = clone(c.style);
        if (c.font && n.type === 'text') Object.assign(n, clone(c.font));
      }
      if (c.effects?.length || only === 'effects') {
        // The target keeps its own warps; the rest of its path effects are replaced.
        const keep = (n.effects ?? []).filter((e) => WARP_EFFECTS.has(e.kind));
        const fx = [...(c.effects ?? []).map((e) => ({ ...clone(e), id: uid('fx') })), ...keep];
        n.effects = fx.length ? fx : undefined;
      }
      s.update(id, {}, true);
    }
    s.emit('change'); s.commit(only === 'all' ? 'Paste style' : 'Paste path effects');
    toast(only === 'all' ? `Style pasted on ${ids.length} object${ids.length === 1 ? '' : 's'}` : 'Path effects pasted');
  }

  private async copyMotion() {
    try { const n = await copyMotionJSON(this.store); toast(`Motion JSON copied (${(n / 1024).toFixed(1)} KB)`); }
    catch { toast('Clipboard blocked by the browser', 'error'); }
  }

  // ───────────── files ─────────────
  private bindDrop() {
    const c = this.canvas.el;
    c.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); c.classList.add('drop'); } });
    c.addEventListener('dragleave', () => c.classList.remove('drop'));
    c.addEventListener('drop', async (e) => {
      e.preventDefault();
      c.classList.remove('drop');
      const r = this.canvas.canvas.getBoundingClientRect();
      const at = this.editor.viewport.toWorld({ x: e.clientX - r.left, y: e.clientY - r.top });
      const dropped = Array.from(e.dataTransfer?.files ?? []);
      // A 3D model (with its textures alongside) opens the 3D Import window.
      if (dropped.some((f) => /\.(obj|fbx|glb|gltf)$/i.test(f.name))) { void import('./model3d/dialog3d').then((m) => m.import3dDialog(this.editor, dropped)); return; }
      for (const f of dropped) await this.openFile(f, true, at);
    });
  }

  private async openFile(f: File, insert = false, at?: Vec) { return busy(`Opening ${f.name}`, () => this.openFileNow(f, insert, at)); }
  private async openFileNow(f: File, insert = false, at?: Vec) {
    try {
      if (f.name.endsWith('.vforge') || f.type === 'application/json') { this.openDoc(parseDoc(await f.text())); toast(`Opened ${f.name}`); return; }
      if (f.type === 'image/svg+xml' || f.name.toLowerCase().endsWith('.svg')) {
        const text = await f.text();
        if (insert) await this.importSVGText(text, f.name.replace(/\.svg$/i, ''));
        else { const { svgToDocument } = await import('../io/svg-import'); this.openDoc(svgToDocument(text, f.name.replace(/\.svg$/i, ''))); }
        return;
      }
      if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name)) {
        // Opened (not placed) with no document in front: the picture becomes a document of its own size.
        if (!insert && (this.docs.home || !this.docs.count)) {
          const bmp = await createImageBitmap(f);
          const w = bmp.width, hh = bmp.height;
          bmp.close();
          this.createDocument({ name: f.name.replace(/\.[a-z0-9]+$/i, ''), width: w, height: hh, background: { color: '#ffffff', alpha: 0 } } as DocSpecX);
          await this.addImage(f, { x: w / 2, y: hh / 2 });
          return;
        }
        await this.addImage(f, at); return;
      }
      toast(`Unsupported file: ${f.name}`, 'error');
    } catch (err) { console.error(err); toast(`Could not open ${f.name}: ${(err as Error).message}`, 'error'); }
  }

  private async importSVGText(text: string, name: string) {
    const { importSVGInto } = await import('../io/svg-import');
    const id = importSVGInto(this.store, text, name);
    if (id) { this.store.setSelection([id]); this.store.commit('Import SVG'); toast(`Imported ${name}`); }
  }

  private async addImage(f: Blob, at?: Vec) {
    const s = this.store, url = await readAsDataURL(f);
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const asset = uid('a');
    s.doc.assets[asset] = url;
    const node = createNode({ type: 'image', name: (f as File).name ?? 'Image', w: img.naturalWidth, h: img.naturalHeight, asset });
    const vp = this.editor.viewport;
    const c = at ?? vp.toWorld({ x: vp.width / 2, y: vp.height / 2 });
    const parent = s.insertionParent();
    const p = apply(invert(s.worldMatrix(parent)), { x: Math.round(c.x - img.naturalWidth / 2), y: Math.round(c.y - img.naturalHeight / 2) });
    node.transform = { ...node.transform, x: p.x, y: p.y, pivotX: img.naturalWidth / 2, pivotY: img.naturalHeight / 2 };
    s.insert(node, parent);
    s.setSelection([node.id]);
    s.commit('Place image');
  }

  /** File › Place Linked File…: a .vforge or .svg as a linked group that follows the file (io/filelink.ts). */
  private async placeLinkedFile() {
    if (!fileLinks.live) { toast('Linked files need the VectorForge app: a browser can’t read a file again when it changes', 'error'); return; }
    const got = await openDialog('Place linked file', [{ name: `${BRAND.name} and SVG`, ext: ['vforge', 'svg'], mime: 'application/json' }]);
    if (!got?.length) return;
    const { file, path } = got[0], s = this.store, vp = this.editor.viewport;
    const st = await native()!.filesystem.getStats(path).catch(() => null);
    const src = await fileSource(path, file, st?.modified ?? Date.now());
    const id = placeLinked(s, src, vp.toWorld({ x: vp.width / 2, y: vp.height / 2 }));
    s.setSelection([id]); s.commit(`Place linked ${src.name}`);
    this.followLinkedFiles();
    toast(`${src.name} is placed linked: saving the file updates it here`);
  }
  /** Follow the files the open document has linked copies of. */
  private followLinkedFiles() {
    followFiles(this.store, (name, k) => { this.store.commit(`Update ${name}`); this.editor.requestRender(); toast(`${name} changed: ${k} linked cop${k === 1 ? 'y' : 'ies'} updated`); });
  }

  private async importFiles() {
    const files = await pickFile('.svg,image/svg+xml,image/png,image/jpeg,image/webp,image/gif,.vforge', true);
    for (const f of files) await this.openFile(f, !f.name.endsWith('.vforge'));
  }

  private async openDialog() {
    const got = await openDialog('Open', [{ name: `${BRAND.name}, SVG and images`, ext: ['vforge', 'svg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'], mime: 'application/json' }], true);
    if (got) { for (const g of got) await this.openPath(g.file, g.path); return; }
    projectsDialog(async (name) => { try { this.openDoc(await loadProject(name)); toast(`Opened ${name}`); } catch (e) { toast(String(e), 'error'); } },
      async () => { const [f] = await pickFile('.vforge,.svg,application/json,image/svg+xml,image/*'); if (f) await this.openFile(f); });
  }

  /** Open a file that has a path: a .vforge remembers it for Save. */
  async openPath(f: File, path: string) {
    // Already open (a tab that's just behind the others): go to it instead of opening a second copy.
    const open = /\.vforge$/i.test(path) ? this.docs.findOpen({ path }) : -1;
    if (open >= 0) { this.docs.reveal(open); toast(`${baseName(path)} is already open`); return; }
    await this.openFile(f);
    rememberRecent(path);
    if (/\.vforge$/i.test(path)) { this.store.doc.filePath = path; this.docs.render(); void this.noteActiveRecent(); }
  }

  /** Opened documents get their own tab (an untouched empty tab is reused, like Illustrator). */
  private openDoc(d: VDocument) {
    if (this.docs.activeIsPristine()) this.docs.replaceActive(d);
    else this.docs.open(d);
  }

  /**
   * Save: back to the file it came from, in that file's format (a .vforge, an SVG, a PDF, a PNG… anything Save As
   * offers); the first time, Save As. A copy also goes to the app's own storage.
   */
  private async save() {
    const d = this.store.doc, f = d.filePath ? formatOfPath(d.filePath) : null;
    if (d.filePath && f) {
      const data = await this.encodeAs(f.id);
      if (data && await writePath(d.filePath, data)) {
        notifySaved(`Saved ${baseName(d.filePath)}${f.lossless ? '' : ` (${f.name})`}`, native() ? d.filePath : null);
        saveProject(d).catch(() => {});
        this.docs.markClean();
        void this.noteActiveRecent();
        return;
      }
    }
    await this.saveAs();
  }
  /** The document in a save format (null when it couldn't be written: the reason is shown). */
  private async encodeAs(f: SaveFormat): Promise<Blob | string | null> {
    try { return await busy(f === 'vforge' ? 'Saving' : `Saving ${f.toUpperCase()}`, () => encodeDocument(this.editor, f, () => serializeDoc(this.store.doc))); }
    catch (e) { toast(`Could not save as ${f.toUpperCase()}: ${(e as Error).message}`, 'error'); return null; }
  }
  /**
   * Save As: Windows' save dialog (the browser's in a browser), starting in the default folder, with every format
   * VectorCraft writes (VectorForge, SVG, SVGZ, PDF, Illustrator, EPS, DXF, EMF, WMF, PNG, JPEG, WebP, BMP, TIFF, ICO,
   * PSD): the name's extension picks the format. Save then keeps writing that file in that format.
   */
  private async saveAs(copy = false) {
    const d = this.store.doc, cur = d.filePath ? formatOfPath(d.filePath) : null;
    // The format first (Windows' save window doesn't say which type was picked in its list), then where.
    const fid = await new Promise<SaveFormat | null>((res) => pickSaveFormat(copy ? 'Save a Copy' : 'Save As', safeName(d.name), cur?.id ?? null, res));
    if (!fid) return;
    const chosen = SAVE_FORMATS.find((x) => x.id === fid)!;
    const picked = await pickSavePath(copy ? 'Save a Copy' : 'Save As', `${safeName(d.name)}.${chosen.ext[0]}`, [{ name: chosen.name, ext: chosen.ext, mime: chosen.mime }], d.filePath && native() ? dirName(d.filePath) : undefined);
    if (!picked) return;
    let path = picked;
    // A name typed with another known extension saves in that format; with none, the chosen one is added.
    let f = formatOfPath(path);
    if (!f) { f = chosen; path += `.${chosen.ext[0]}`; }
    const data = await this.encodeAs(f.id);
    if (!data) return;
    const where = await writeFilePath(path, data, f.mime);
    rememberRecent(where);
    if (copy) { notifySaved(`Saved a copy: ${baseName(where)}`, native() ? where : null); return; }
    d.filePath = where;
    d.name = baseName(where).replace(/\.[a-z0-9]+$/i, '');
    this.store.emit('change');
    this.docs.render();
    saveProject(d).catch(() => {});
    // Only a format that reopens as it is counts as saved (the others are copies of the art).
    if (f.lossless) this.docs.markClean();
    void this.noteActiveRecent();
    notifySaved(`Saved ${baseName(where)}${f.lossless ? '' : ` as ${f.name}`}`, native() ? where : null);
  }

  private async exportPNG(scales: number[], bleed: boolean, ids?: string[]) {
    const { exportPNG } = await import('../io/png-export');
    const name = ids?.length === 1 ? this.store.get(ids[0])!.name : this.store.doc.name;
    // The folder window always comes up, opened in the export folder, so the place can still be changed.
    let dir = await this.exportFolder();
    if (canPickFolders()) { const f = await pickFolder('Export PNG to this folder', dir?.path); if (!f) return; dir = f; }
    try { await busy('Exporting', () => exportPNG(this.editor, { ids, scales, bleed, name, write: (f, b) => writeInto(dir, f, b, 'image/png') })); notifySaved(`Exported PNG ${scales.map((x) => `${x}x`).join(', ')}${bleed ? ' with edge bleed' : ''} (${engine().name})`, native() && dir?.path ? dir.path : null, { folder: true }); }
    catch (e) { toast(`Export failed: ${(e as Error).message}`, 'error'); }
  }

  private async exportSVG(ids?: string[], embed = false) {
    const { exportSVG } = await import('@forge/drawing/io/svg-export');
    const name = ids?.length === 1 ? this.store.get(ids[0])!.name : this.store.doc.name;
    const path = await saveDialog(embed ? 'Save as Inkscape SVG' : 'Export SVG', `${safeName(name)}.svg`, exportSVG(this.store, { ids, embedProject: embed }), [{ name: 'SVG', ext: ['svg'], mime: 'image/svg+xml' }], (await this.exportFolder())?.path);
    if (path) { rememberRecent(path); notifySaved(`Exported ${baseName(path)}`, native() ? path : null); }
  }
  /** File › Export PDF: one page per artboard (the selection alone when objects are selected). */
  private async exportPDF(ids?: string[]) {
    const { exportPDF } = await import('../io/pdf-export');
    const name = ids?.length === 1 ? this.store.get(ids[0])!.name : this.store.doc.name;
    const blob = await busy('Exporting PDF', () => exportPDF(this.editor, ids?.length ? { ids, area: selectionBounds(this.store, ids) ?? undefined, artboards: false } : {}));
    const path = await saveDialog('Export PDF', `${safeName(name)}.pdf`, blob, [{ name: 'PDF', ext: ['pdf'], mime: 'application/pdf' }], (await this.exportFolder())?.path);
    if (path) { rememberRecent(path); notifySaved(`Exported ${baseName(path)}`, native() ? path : null); }
  }
  /** Where exports go: the document's folder, else the default folder. */
  async exportFolder(): Promise<Folder | null> {
    const d = this.store.doc;
    if (d.filePath && native()) return { path: dirName(d.filePath) };
    return defaultFolder();
  }

  private offsetPrompt() {
    askText('Offset Path', 'Distance in px (negative insets)', '2', (v) => this.offsetBy(v));
  }
  private offsetBy(v: string | null) {
    const d = v ? evalMath(v) ?? NaN : NaN;
    if (!Number.isNaN(d) && d !== 0) cmd.offsetSelection(this.store, d);
  }


  private zoomTo(z: number) {
    const vp = this.editor.viewport;
    vp.zoomAt({ x: vp.width / 2, y: vp.height / 2 }, z / vp.zoom);
    this.store.emit('view');
    this.editor.requestRender();
  }
  private fitSelection() {
    const b = selectionBounds(this.store);
    if (b) { this.editor.viewport.fit(b, 80); this.store.emit('view'); this.editor.requestRender(); }
  }
  private fitDrawing() {
    let b = null as ReturnType<typeof worldBounds>;
    for (const id of this.store.doc.root) { const r = worldBounds(this.store, id); if (r) b = b ? { x: Math.min(b.x, r.x), y: Math.min(b.y, r.y), w: Math.max(b.x + b.w, r.x + r.w) - Math.min(b.x, r.x), h: Math.max(b.y + b.h, r.y + r.h) - Math.min(b.y, r.y) } : r; }
    if (b) { this.editor.viewport.fit(b, 60); this.store.emit('view'); this.editor.requestRender(); }
  }

  /** Called once the SVG exporter is loaded so copy events can provide SVG synchronously. */
  async warmup() {
    const { exportSVG } = await import('@forge/drawing/io/svg-export');
    this.svgCache = (ids) => exportSVG(this.store, { ids, inkscape: false });
  }
}
