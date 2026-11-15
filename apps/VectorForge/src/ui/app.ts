import { apply, invert, matrixToTransform, multiply, type Vec } from '../core/math/matrix';
import { Editor, type ToolId } from '../core/editor';
import { Store } from '../core/model/store';
import { createDocument, createNode, uid } from '../core/model/factory';
import { isContainer, type VDocument, type VNode } from '../core/model/types';
import { clearGeometryCache, selectionBounds } from '../core/geometry/compute';
import { engine } from '../core/geometry/boolean';
import { loadWasmEngine } from '../core/geometry/wasm';
import * as cmd from '../core/commands';
import { SelectTool } from '../core/tools/select-tool';
import { DirectTool } from '../core/tools/direct-tool';
import { PenTool, ShapeTool, TextTool } from '../core/tools/create-tools';
import { ShapeBuilderTool } from '../core/tools/shape-builder';
import { autosave, loadAutosave, loadProject, parseDoc, saveProject, serializeDoc } from '../io/project';
import { MotionBridge, copyMotionJSON } from '../io/motion-bridge';
import { download, pickFile, readAsDataURL, safeName } from '../io/download';
import { CanvasView, isTyping } from './canvas-view';
import { Inspector } from './inspector';
import { LayersPanel } from './layers';
import { nineSlicePreview, projectsDialog, shortcutsDialog } from './dialogs';
import { h, svgIcon, toast } from './dom';
import { ICONS, type IconName } from './icons';

interface ClipboardData { nodes: VNode[]; roots: { id: string; world: number[] }[]; assets: Record<string, string>; svg: string }
interface InstallPrompt extends Event { prompt(): Promise<void> }

const TOOLS: [ToolId | 'radial', IconName, string, string][] = [
  ['select', 'select', 'Select / Transform', 'V'],
  ['direct', 'direct', 'Direct node edit', 'A'],
  ['pen', 'pen', 'Pen (cubic Bézier)', 'P'],
  ['rect', 'rect', 'Rectangle', 'R'],
  ['ellipse', 'ellipse', 'Ellipse', 'O'],
  ['text', 'text', 'Text', 'T'],
  ['radial', 'radial', 'Radial array generator', 'G'],
  ['builder', 'builder', 'Shape Builder', 'X'],
];

/** Application shell: wires store, editor, tools, panels, menus, shortcuts and persistence. */
export class App {
  readonly store: Store;
  readonly editor: Editor;
  readonly canvas: CanvasView;
  private inspector: Inspector;
  private layers: LayersPanel;
  private status!: HTMLSpanElement;
  private coords!: HTMLSpanElement;
  private zoomLabel!: HTMLButtonElement;
  private engineBadge!: HTMLSpanElement;
  private toolButtons = new Map<string, HTMLButtonElement>();
  private snapButtons: Record<string, HTMLButtonElement> = {};
  private clipboard: ClipboardData | null = null;
  private installPrompt: InstallPrompt | null = null;
  private autosaveTimer = 0;
  readonly bridge: MotionBridge;

  constructor(private root: HTMLElement) {
    this.store = new Store();
    this.editor = new Editor(this.store);
    const ed = this.editor;
    ed.register(new SelectTool(ed));
    ed.register(new DirectTool(ed));
    ed.register(new PenTool(ed));
    ed.register(new ShapeTool(ed, 'rect'));
    ed.register(new ShapeTool(ed, 'ellipse'));
    ed.register(new TextTool(ed));
    ed.register(new ShapeBuilderTool(ed));
    this.canvas = new CanvasView(ed);
    this.inspector = new Inspector(ed);
    this.layers = new LayersPanel(ed);
    this.inspector.onExportPNG = (scales, bleed, ids) => this.exportPNG(scales, bleed, ids);
    this.inspector.onExportSVG = (ids) => this.exportSVG(ids);
    this.inspector.onSlicePreview = (id) => nineSlicePreview(ed, id);
    this.layout();
    ed.setTool('select');
    this.bridge = new MotionBridge(this.store);
    this.bindStore();
    this.bindKeys();
    this.bindClipboard();
    this.bindDrop();
    this.boot();
  }

  // ───────────── layout ─────────────
  private layout() {
    const s = this.store, ed = this.editor;
    const menu = (label: string, items: ([string, () => void, string?] | null)[]) => {
      const pop = h('div', { class: 'menu-pop' }, ...items.map((it) => it ? h('button', { class: 'menu-item', onclick: () => { pop.parentElement!.classList.remove('open'); it[1](); } }, h('span', {}, it[0]), it[2] ? h('kbd', {}, it[2]) : null) : h('div', { class: 'menu-sep' })));
      const wrap = h('div', { class: 'menu' }, h('button', { class: 'menu-btn', onclick: (e: Event) => { e.stopPropagation(); const open = wrap.classList.contains('open'); document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')); if (!open) wrap.classList.add('open'); } }, label), pop);
      wrap.addEventListener('pointerenter', () => { if (document.querySelector('.menu.open') && !wrap.classList.contains('open')) { document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')); wrap.classList.add('open'); } });
      return wrap;
    };
    document.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('.menu')) document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')); });

    const fileMenu = menu('File', [
      ['New', () => this.newDocument(), 'Ctrl+Alt+N'],
      ['Open…', () => this.openDialog(), 'Ctrl+O'],
      ['Save', () => this.save(), 'Ctrl+S'],
      ['Save as…', () => this.saveAs()],
      null,
      ['Import SVG / image…', () => this.importFiles(), 'Ctrl+I'],
      ['Export PNG (1x, 2x, 4x)', () => this.exportPNG([1, 2, 4], true, cmd.topLevelSelection(s).length ? cmd.topLevelSelection(s) : undefined), 'Ctrl+E'],
      ['Export SVG', () => this.exportSVG(cmd.topLevelSelection(s).length ? cmd.topLevelSelection(s) : undefined), 'Ctrl+Shift+E'],
      ['Export Inkscape SVG (lossless)', () => this.exportSVG(undefined, true)],
      ['Download project (.vforge)', () => download(serializeDoc(s.doc), `${safeName(s.doc.name)}.vforge`, 'application/json')],
      null,
      ['Install app…', () => this.install()],
    ]);
    const editMenu = menu('Edit', [
      ['Undo', () => s.undo(), 'Ctrl+Z'], ['Redo', () => s.redo(), 'Ctrl+Shift+Z'], null,
      ['Cut', () => { this.copy(); cmd.deleteSelection(s); }, 'Ctrl+X'], ['Copy', () => this.copy(), 'Ctrl+C'], ['Paste', () => this.pasteInternal(), 'Ctrl+V'],
      ['Duplicate', () => cmd.duplicate(s), 'Ctrl+D'], ['Delete', () => cmd.deleteSelection(s), 'Del'], null,
      ['Select all', () => cmd.selectAll(s), 'Ctrl+A'],
      ['Copy as Motion JSON', () => this.copyMotion(), 'Ctrl+Shift+C'],
    ]);
    const objMenu = menu('Object', [
      ['Group', () => cmd.group(s), 'Ctrl+G'], ['Ungroup / Release', () => cmd.ungroup(s), 'Ctrl+Shift+G'], null,
      ['Union', () => cmd.createBoolean(s, 'union'), 'Ctrl++'], ['Subtract', () => cmd.createBoolean(s, 'subtract'), 'Ctrl+-'],
      ['Intersect', () => cmd.createBoolean(s, 'intersect'), 'Ctrl+*'], ['Exclude', () => cmd.createBoolean(s, 'exclude'), 'Ctrl+^'],
      ['Bake to path', () => cmd.bakeSelection(s), 'Ctrl+Shift+B'], ['Shape Builder', () => ed.setTool('builder'), 'X'], null,
      ['Combine', () => cmd.combine(s), 'Ctrl+K'], ['Break apart', () => cmd.breakApart(s), 'Ctrl+Shift+K'],
      ['Outset…', () => this.offsetPrompt(1)], ['Inset…', () => this.offsetPrompt(-1)], null,
      ['Radial array', () => cmd.createRadial(s), 'G'],
      ['Raise', () => cmd.zOrder(s, 'raise'), 'PgUp'], ['Lower', () => cmd.zOrder(s, 'lower'), 'PgDn'],
      ['Bring to front', () => cmd.zOrder(s, 'top'), 'Home'], ['Send to back', () => cmd.zOrder(s, 'bottom'), 'End'], null,
      ['Flip horizontal', () => cmd.flip(s, 'x'), 'Shift+H'], ['Flip vertical', () => cmd.flip(s, 'y'), 'Shift+V'],
      ['New layer', () => cmd.addLayer(s), 'Ctrl+Shift+N'],
    ]);
    const viewMenu = menu('View', [
      ['Zoom in', () => this.canvas.zoomBy(1.25), '+'], ['Zoom out', () => this.canvas.zoomBy(0.8), '-'],
      ['Actual pixels', () => this.zoomTo(1), '1'], ['Fit artboard', () => this.canvas.fitArtboard(), 'Shift+1'], ['Fit selection', () => this.fitSelection(), 'Shift+2'], null,
      ['Toggle pixel grid', () => { ed.showPixelGrid = !ed.showPixelGrid; ed.requestRender(); }],
      ['Toggle outline view', () => { ed.outlineMode = !ed.outlineMode; ed.requestRender(); }, 'Shift+O'], null,
      ['Keyboard shortcuts', () => shortcutsDialog(), '?'],
    ]);

    const boolBtn = (op: 'union' | 'subtract' | 'intersect' | 'exclude', icon: IconName, title: string) =>
      h('button', { class: 'icon-btn', title, onclick: () => cmd.createBoolean(s, op) }, svgIcon(ICONS[icon]));
    const snapBtn = (key: 'pixel' | 'smart' | 'guides', icon: IconName, title: string) => {
      const b = h('button', { class: `icon-btn toggle${ed.snapper.settings[key] ? ' active' : ''}`, title, onclick: () => { ed.snapper.settings[key] = !ed.snapper.settings[key]; b.classList.toggle('active', ed.snapper.settings[key]); ed.requestRender(); } }, svgIcon(ICONS[icon]));
      this.snapButtons[key] = b;
      return b;
    };
    this.zoomLabel = h('button', { class: 'zoom-label', title: 'Click: fit artboard', onclick: () => this.canvas.fitArtboard() }, '100%');
    this.engineBadge = h('span', { class: 'badge', title: 'Geometry engine' }, 'JS');

    const topbar = h('div', { class: 'topbar' },
      h('div', { class: 'brand', title: 'VectorForge' }, svgIcon('<path d="M2.5 3h3l2.5 7 2.5-7h3L9.5 13h-3z" fill="currentColor" stroke="none"/>', 16), h('span', {}, 'VectorForge')),
      fileMenu, editMenu, objMenu, viewMenu,
      h('div', { class: 'sep' }),
      h('div', { class: 'group', title: 'Non-destructive booleans' },
        boolBtn('union', 'union', 'Union (Ctrl++)'), boolBtn('subtract', 'subtract', 'Subtract (Ctrl+-)'),
        boolBtn('intersect', 'intersect', 'Intersect (Ctrl+*)'), boolBtn('exclude', 'exclude', 'Exclude (Ctrl+^)'),
        h('button', { class: 'text-btn', title: 'Bake to Path (Ctrl+Shift+B)', onclick: () => cmd.bakeSelection(s) }, svgIcon(ICONS.bake), h('span', {}, 'Bake')),
      ),
      h('div', { class: 'spacer' }),
      h('div', { class: 'group', title: 'Snapping' },
        snapBtn('pixel', 'grid', "Pixel-grid snapping (Ctrl+') — hold Alt to bypass"),
        snapBtn('smart', 'magnet', 'Smart alignment guides'),
        snapBtn('guides', 'guides', 'Snap to guides'),
      ),
      h('button', { class: 'icon-btn', title: 'Copy Motion JSON (Ctrl+Shift+C)', onclick: () => this.copyMotion() }, svgIcon(ICONS.motion)),
      h('button', { class: 'icon-btn', title: 'Shortcuts (?)', onclick: () => shortcutsDialog() }, svgIcon(ICONS.keyboard)),
      this.zoomLabel,
    );

    const toolbar = h('div', { class: 'toolbar' }, ...TOOLS.map(([id, icon, title, key]) => {
      const b = h('button', { class: 'tool-btn', title: `${title} (${key})`, onclick: () => (id === 'radial' ? cmd.createRadial(s) : ed.setTool(id)) }, svgIcon(ICONS[icon], 18));
      this.toolButtons.set(id, b);
      return b;
    }), h('div', { class: 'spacer' }),
      h('button', { class: 'tool-btn', title: 'Undo (Ctrl+Z)', onclick: () => s.undo() }, svgIcon(ICONS.undo, 18)),
      h('button', { class: 'tool-btn', title: 'Redo (Ctrl+Shift+Z)', onclick: () => s.redo() }, svgIcon(ICONS.redo, 18)));

    this.status = h('span', { class: 'status-text' });
    this.coords = h('span', { class: 'coords' });
    const statusbar = h('div', { class: 'statusbar' }, this.status, h('div', { class: 'spacer' }), this.coords, this.engineBadge);

    const side = h('aside', { class: 'sidebar' }, h('div', { class: 'inspector-wrap' }, this.inspector.el), h('div', { class: 'resizer', title: 'Drag to resize' }), this.layers.el);
    this.bindSideResizer(side);

    this.root.append(h('div', { class: 'app' }, topbar, h('div', { class: 'main' }, toolbar, this.canvas.el, side), statusbar));
    this.canvas.onCursor = (w: Vec) => { this.coords.textContent = `${Math.round(w.x)}, ${Math.round(w.y)}`; };
  }

  private bindSideResizer(side: HTMLElement) {
    const rz = side.querySelector<HTMLElement>('.resizer')!;
    const insp = side.querySelector<HTMLElement>('.inspector-wrap')!;
    rz.addEventListener('pointerdown', (e) => {
      rz.setPointerCapture(e.pointerId);
      const start = e.clientY, h0 = insp.getBoundingClientRect().height;
      const mv = (ev: PointerEvent) => { insp.style.flex = `0 0 ${Math.max(120, Math.min(side.clientHeight - 120, h0 + ev.clientY - start))}px`; };
      const up = () => { rz.removeEventListener('pointermove', mv); rz.removeEventListener('pointerup', up); };
      rz.addEventListener('pointermove', mv); rz.addEventListener('pointerup', up);
    });
  }

  private bindStore() {
    const s = this.store, ed = this.editor;
    s.on('tool', (id) => { for (const [k, b] of this.toolButtons) b.classList.toggle('active', k === id); });
    s.on('status', (m) => { this.status.textContent = String(m ?? ''); });
    s.on('view', () => { this.zoomLabel.textContent = `${Math.round(ed.viewport.zoom * 100)}%`; });
    s.on('change', () => {
      this.zoomLabel.textContent = `${Math.round(ed.viewport.zoom * 100)}%`;
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = window.setTimeout(() => autosave(s.doc).catch(() => {}), 800);
      document.title = `${s.doc.name} — VectorForge`;
    });
    s.on('load', () => { clearGeometryCache(); this.canvas.fitArtboard(); });
  }

  private async boot() {
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); this.installPrompt = e as InstallPrompt; });
    const saved = await loadAutosave().catch(() => null);
    if (saved) this.store.load(saved);
    else this.seedDocument();
    // PWA file handlers (open .svg/.vforge from the OS).
    const lq = (window as unknown as { launchQueue?: { setConsumer(cb: (p: { files: FileSystemFileHandle[] }) => void): void } }).launchQueue;
    lq?.setConsumer(async (params) => { for (const fh of params.files) await this.openFile(await fh.getFile()); });
    const eng = await loadWasmEngine();
    this.engineBadge.textContent = eng.name === 'wasm' ? 'WASM' : 'JS';
    this.engineBadge.classList.toggle('wasm', eng.name === 'wasm');
    this.engineBadge.title = eng.name === 'wasm' ? 'Rust/WASM geometry engine active' : 'JS geometry engine (run `npm run wasm` to build the Rust engine)';
    this.store.emit('status', 'Ready — press ? for shortcuts');
    this.editor.requestRender();
  }

  /** A starter radial menu so the canvas isn't empty on first launch. */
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
  }

  // ───────────── keyboard ─────────────
  private bindKeys() {
    const s = this.store, ed = this.editor;
    window.addEventListener('keydown', (e) => {
      if (isTyping(e) || document.querySelector('.modal-back')) return;
      if (ed.tool.key?.(e)) { e.preventDefault(); return; }
      const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      const run = (fn: () => void) => { e.preventDefault(); fn(); };
      if (ctrl) {
        if (k === 'z' && !e.shiftKey) return run(() => { if (!ed.tool.busy?.()) s.undo(); });
        if ((k === 'z' && e.shiftKey) || k === 'y') return run(() => s.redo());
        if (k === 'c' && e.shiftKey) return run(() => this.copyMotion());
        if (k === 'd') return run(() => cmd.duplicate(s));
        if (k === 'g' && e.shiftKey) return run(() => cmd.ungroup(s));
        if (k === 'g') return run(() => cmd.group(s));
        if (k === 'k' && e.shiftKey) return run(() => cmd.breakApart(s));
        if (k === 'k') return run(() => cmd.combine(s));
        if (k === 'a') return run(() => cmd.selectAll(s));
        if (k === 's') return run(() => (e.shiftKey ? this.saveAs() : this.save()));
        if (k === 'o') return run(() => this.openDialog());
        if (k === 'i') return run(() => this.importFiles());
        if (k === 'e' && e.shiftKey) return run(() => this.exportSVG(cmd.topLevelSelection(s).length ? cmd.topLevelSelection(s) : undefined));
        if (k === 'e') return run(() => this.exportPNG([1, 2, 4], true, cmd.topLevelSelection(s).length ? cmd.topLevelSelection(s) : undefined));
        if (k === 'b' && e.shiftKey) return run(() => cmd.bakeSelection(s));
        if (k === 'n' && e.shiftKey) return run(() => cmd.addLayer(s));
        if (k === 'n' && e.altKey) return run(() => this.newDocument());
        if (e.key === '+' || e.key === '=') return run(() => (cmd.topLevelSelection(s).length >= 2 || s.get(s.selection[0])?.type === 'boolean' ? cmd.createBoolean(s, 'union') : this.canvas.zoomBy(1.25)));
        if (e.key === '-' || e.key === '_') return run(() => (cmd.topLevelSelection(s).length >= 2 || s.get(s.selection[0])?.type === 'boolean' ? cmd.createBoolean(s, 'subtract') : this.canvas.zoomBy(0.8)));
        if (e.key === '*' || (e.key === '8' && e.shiftKey)) return run(() => cmd.createBoolean(s, 'intersect'));
        if (e.key === '^' || (e.key === '6' && e.shiftKey)) return run(() => cmd.createBoolean(s, 'exclude'));
        if (e.key === "'") return run(() => { ed.snapper.settings.pixel = !ed.snapper.settings.pixel; this.snapButtons.pixel.classList.toggle('active', ed.snapper.settings.pixel); toast(`Pixel snapping ${ed.snapper.settings.pixel ? 'on' : 'off'}`); });
        if (e.key === '0') return run(() => this.canvas.fitArtboard());
        if (e.key === '1') return run(() => this.zoomTo(1));
        return;
      }
      if (e.altKey) return;
      if (e.shiftKey) {
        if (e.key === '!' || e.code === 'Digit1') return run(() => this.canvas.fitArtboard());
        if (e.key === '@' || e.code === 'Digit2') return run(() => this.fitSelection());
        if (k === 'h') return run(() => cmd.flip(s, 'x'));
        if (k === 'v') return run(() => cmd.flip(s, 'y'));
        if (k === 'o') return run(() => { ed.outlineMode = !ed.outlineMode; ed.requestRender(); });
      }
      if (e.key === '?') return run(() => shortcutsDialog());
      if (e.shiftKey && !e.key.startsWith('Arrow')) return;
      switch (k) {
        case 'v': return run(() => ed.setTool('select'));
        case 'a': return run(() => ed.setTool('direct'));
        case 'p': return run(() => ed.setTool('pen'));
        case 'r': return run(() => ed.setTool('rect'));
        case 'o': return run(() => ed.setTool('ellipse'));
        case 't': return run(() => ed.setTool('text'));
        case 'g': return run(() => cmd.createRadial(s));
        case 'x': return run(() => ed.setTool('builder'));
        case '1': return run(() => this.zoomTo(1));
        case '+': case '=': return run(() => this.canvas.zoomBy(1.25));
        case '-': return run(() => this.canvas.zoomBy(0.8));
        case 'delete': case 'backspace': return run(() => cmd.deleteSelection(s));
        case 'pageup': return run(() => cmd.zOrder(s, 'raise'));
        case 'pagedown': return run(() => cmd.zOrder(s, 'lower'));
        case 'home': return run(() => cmd.zOrder(s, 'top'));
        case 'end': return run(() => cmd.zOrder(s, 'bottom'));
        case 'enter': {
          const n = s.get(s.selection[0]);
          if (n && isContainer(n) && n.type !== 'layer') return run(() => { s.scope = n.id; s.setSelection(n.children.slice(-1)); });
          if (n && (n.type === 'path' || n.type === 'rect' || n.type === 'ellipse')) return run(() => ed.setTool('direct'));
          if (n?.type === 'text') return run(() => ed.editText(n.id, false));
          return;
        }
      }
      if (e.key.startsWith('Arrow') && s.selection.length) {
        const st = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0, dy = e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0;
        return run(() => { for (const id of cmd.topLevelSelection(s)) cmd.translateWorld(s, id, dx, dy); s.emit('change'); s.commit('Nudge'); });
      }
    });
  }

  // ───────────── clipboard ─────────────
  private bindClipboard() {
    document.addEventListener('copy', (e) => { if (isTyping(e) || !this.store.selection.length) return; e.preventDefault(); const svg = this.copy(); e.clipboardData?.setData('text/plain', svg); e.clipboardData?.setData('image/svg+xml', svg); });
    document.addEventListener('cut', (e) => { if (isTyping(e) || !this.store.selection.length) return; e.preventDefault(); const svg = this.copy(); e.clipboardData?.setData('text/plain', svg); cmd.deleteSelection(this.store); });
    document.addEventListener('paste', async (e) => {
      if (isTyping(e)) return;
      e.preventDefault();
      const dt = e.clipboardData;
      const files = Array.from(dt?.files ?? []);
      if (files.length) { for (const f of files) await this.openFile(f, true); return; }
      const text = dt?.getData('image/svg+xml') || dt?.getData('text/plain') || '';
      if (this.clipboard && text === this.clipboard.svg) { this.pasteInternal(); return; }
      if (/<svg[\s>]/i.test(text)) { await this.importSVGText(text, 'Pasted SVG'); return; }
      if (this.clipboard) this.pasteInternal();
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
    }
    // SVG text goes on the system clipboard so Inkscape/Figma/browsers can paste it too.
    const svg = this.svgCache?.(ids) ?? `<!-- vectorforge:${uid('clip')} -->`;
    this.clipboard = { nodes, roots: ids.map((id) => ({ id, world: s.worldMatrix(id) })), assets, svg };
    toast(`Copied ${ids.length} object${ids.length > 1 ? 's' : ''}`);
    return svg;
  }
  private svgCache: ((ids: string[]) => string) | null = null;

  private pasteInternal() {
    const c = this.clipboard, s = this.store;
    if (!c) return;
    Object.assign(s.doc.assets, c.assets);
    const map = new Map(c.nodes.map((n) => [n.id, uid()]));
    const parent = s.insertionParent();
    const pinv = invert(s.worldMatrix(parent));
    const created: string[] = [];
    for (const src of c.nodes) {
      const n = JSON.parse(JSON.stringify(src)) as VNode;
      n.id = map.get(src.id)!;
      if (isContainer(n)) n.children = n.children.map((ch) => map.get(ch)!);
      const root = c.roots.find((r) => r.id === src.id);
      if (root) {
        n.parent = parent;
        n.transform = matrixToTransform(multiply(pinv, root.world as [number, number, number, number, number, number]), n.transform.pivotX, n.transform.pivotY);
        s.doc.nodes[n.id] = n;
        s.childrenOf(parent).push(n.id);
        created.push(n.id);
      } else {
        n.parent = map.get(src.parent!) ?? null;
        s.doc.nodes[n.id] = n;
      }
    }
    for (const id of created) s.changed(id);
    s.emit('structure');
    s.setSelection(created);
    s.commit('Paste');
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
      for (const f of Array.from(e.dataTransfer?.files ?? [])) await this.openFile(f, true, at);
    });
  }

  private async openFile(f: File, insert = false, at?: Vec) {
    try {
      if (f.name.endsWith('.vforge') || f.type === 'application/json') { this.store.load(parseDoc(await f.text())); toast(`Opened ${f.name}`); return; }
      if (f.type === 'image/svg+xml' || f.name.toLowerCase().endsWith('.svg')) {
        const text = await f.text();
        if (insert) await this.importSVGText(text, f.name.replace(/\.svg$/i, ''));
        else { const { svgToDocument } = await import('../io/svg-import'); this.store.load(svgToDocument(text, f.name.replace(/\.svg$/i, ''))); }
        return;
      }
      if (f.type.startsWith('image/')) { await this.addImage(f, at); return; }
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

  private async importFiles() {
    const files = await pickFile('.svg,image/svg+xml,image/png,image/jpeg,image/webp,image/gif,.vforge', true);
    for (const f of files) await this.openFile(f, !f.name.endsWith('.vforge'));
  }

  private openDialog() {
    projectsDialog(async (name) => { try { this.store.load(await loadProject(name)); toast(`Opened ${name}`); } catch (e) { toast(String(e), 'error'); } },
      async () => { const [f] = await pickFile('.vforge,.svg,application/json,image/svg+xml'); if (f) await this.openFile(f); });
  }

  private async save() {
    try { await saveProject(this.store.doc); toast(`Saved “${this.store.doc.name}” to browser storage`); }
    catch { download(serializeDoc(this.store.doc), `${safeName(this.store.doc.name)}.vforge`, 'application/json'); }
  }
  private async saveAs() {
    const name = prompt('Project name', this.store.doc.name);
    if (!name) return;
    this.store.doc.name = name.trim();
    this.store.emit('change');
    this.store.commit('Rename document');
    await this.save();
  }

  private newDocument() {
    if (!confirm('Start a new document? Unsaved changes stay in autosave until you edit the new one.')) return;
    const d: VDocument = createDocument('Untitled');
    this.store.load(d);
  }

  private async exportPNG(scales: number[], bleed: boolean, ids?: string[]) {
    const { exportPNG } = await import('../io/png-export');
    const name = ids?.length === 1 ? this.store.get(ids[0])!.name : this.store.doc.name;
    try { await exportPNG(this.editor, { ids, scales, bleed, name }); toast(`Exported PNG ${scales.map((x) => `${x}x`).join(', ')}${bleed ? ' with edge bleed' : ''} (${engine().name})`); }
    catch (e) { toast(`Export failed: ${(e as Error).message}`, 'error'); }
  }

  private async exportSVG(ids?: string[], embed = false) {
    const { exportSVG } = await import('../io/svg-export');
    const name = ids?.length === 1 ? this.store.get(ids[0])!.name : this.store.doc.name;
    download(exportSVG(this.store, { ids, embedProject: embed }), `${safeName(name)}.svg`, 'image/svg+xml');
  }

  private offsetPrompt(sign: 1 | -1) {
    const v = prompt(`${sign > 0 ? 'Outset' : 'Inset'} distance (px)`, '2');
    const d = v ? parseFloat(v) : NaN;
    if (!Number.isNaN(d) && d > 0) cmd.offsetSelection(this.store, sign * d);
  }

  private async install() {
    if (this.installPrompt) { await this.installPrompt.prompt(); this.installPrompt = null; }
    else toast('Use your browser’s “Install app” menu (the app is already installable offline).');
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

  /** Called once the SVG exporter is loaded so copy events can provide SVG synchronously. */
  async warmup() {
    const { exportSVG } = await import('../io/svg-export');
    this.svgCache = (ids) => exportSVG(this.store, { ids, inkscape: false });
  }
}
