// Custom extensions: small JavaScript files you write (or have an AI assistant write from the prompt in
// docs/EXTENSIONS.md, copied from Extensions › Manage Extensions…). Each one runs once at start-up with a `vf` object
// and registers commands with `vf.register({...})`; the commands show under Extensions › Custom (and in the command
// palette, where they can get shortcuts). Extensions are kept in the app's settings (localStorage), so they survive
// restarts; Export saves one as a .js file to share.
//
// `vf` is the only door into the app, and it is versioned (`vf.version`): it works with plain copies of nodes and
// page-space boxes, and every change goes through the store, so Undo works and nothing is left half done (`vf.commit`
// makes one undo step; `vf.revert` drops changes not yet committed). Dialogs are built from the app's own input
// components (number boxes, dropdowns, color boxes), with a live preview.
import type { Editor } from '../core/editor';
import { byPaintOrder, centerNewPivots, centerPivot, cloneSubtree, indexInParent, topLevelSelection } from '@forge/drawing/commands';
import { selectionBounds } from '@forge/drawing/geometry/compute';
import { parsePathData } from '@forge/drawing/geometry/svgpath';
import { pathToSVG } from '@forge/drawing/geometry/path';
import { createNode, uid } from '@forge/drawing/model/factory';
import { artRegion, pathFromRegion, sweepRegion } from '../core/geometry/artregion';
import { engine, type RingSet } from '@forge/drawing/geometry/boolean';
import type { GroupNode, Style, TextNode, VNode } from '@forge/drawing/model/types';
import { invert, matrixToTransform, multiply, type Mat, type Rect } from '@forge/drawing/math/matrix';
import { hexToRgb, rgbToHex } from '@forge/drawing/renderer/paint';
import { hexToHsv, hslToRgb, hsvToHex, rgbToHsl, shiftHsv } from './colormath';
import { mapPaint, paintColors } from './recolor';
import { renderRaster } from '../io/png-export';
import { encodePNG } from '../io/png-encode';
import { download, pickFile, safeName } from '../io/download';
import { modal } from './dialogs';
import { contextMenu } from './ctxmenu';
import { CodeEditor, type CodeLang } from './components/codeeditor';
import { h, svgIcon, toast } from './dom';
import { ICONS, type IconName } from './icons';
import { buildForm, type ExtField, type FormController } from './extui';
import type { Keymap } from './keymap';
import PROMPT from '../../docs/EXTENSIONS.md?raw';
import OBJECT_WRAPPER from '../../docs/examples/object-wrapper.vfext.js?raw';
import HUE_CHANGER from '../../docs/examples/hue-changer.vfext.js?raw';
import STICKER from '../../docs/examples/sticker-outline.vfext.js?raw';
import LONG_SHADOW from '../../docs/examples/long-shadow.vfext.js?raw';

/** Examples that come with the app (Manage Extensions › Add example). */
export const EXAMPLES: { name: string; code: string }[] = [
  { name: 'Object Wrapper & Whiten', code: OBJECT_WRAPPER },
  { name: 'Hue Changer (the built-in one, as an editable copy)', code: HUE_CHANGER },
  { name: 'Sticker Outline (the built-in one, as an editable copy)', code: STICKER },
  { name: 'Long Shadow / Extrude (the built-in one, as an editable copy)', code: LONG_SHADOW },
];

/**
 * Extensions that ship with the app but are written with the public `vf` API, so they double as proof that the AI
 * prompt is enough to build them. `ids` maps each registered command to the app's own command id (menus use those).
 */
const BUILTIN: { code: string; ids: Record<string, string> }[] = [
  { code: HUE_CHANGER, ids: { 'hue-changer': 'ext.hueChanger' } },
  { code: STICKER, ids: { 'sticker-outline': 'ext.stickerOutline' } },
  { code: LONG_SHADOW, ids: { 'long-shadow': 'ext.longShadow' } },
];

export const EXT_API_VERSION = 1;
export const EXTENSION_PROMPT: string = PROMPT;

/** A stored extension (its source and whether it loads). */
export interface StoredExtension { id: string; name: string; code: string; enabled: boolean }
/** A command an extension registered. */
export interface ExtCommand { id: string; name: string; menu?: string; description?: string; needsSelection?: boolean; run: () => void | Promise<void>; ext: string }
export type { ExtField } from './extui';

const KEY = 'vf.extensions';
export const EXT = { list: [] as StoredExtension[], commands: [] as ExtCommand[], errors: new Map<string, string>() };

function loadList(): StoredExtension[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as StoredExtension[]; } catch { return []; }
}
function saveList() { try { localStorage.setItem(KEY, JSON.stringify(EXT.list)); } catch { toast('Couldn’t save the extensions (storage full?)', 'error'); } }

/** The name in a `// @name …` header line, else the first registered command's, else "Extension". */
export function extName(code: string): string {
  return /^\s*\/\/\s*@name\s+(.+)$/m.exec(code)?.[1].trim() ?? /name\s*:\s*['"`]([^'"`]+)['"`]/.exec(code)?.[1] ?? 'Extension';
}

// ───────────── the API ─────────────

function makeApi(ed: Editor, keys: Keymap, extId: string, builtin?: Record<string, string>) {
  const s = ed.store;
  const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const need = (id: string) => { const n = s.get(id); if (!n) throw new Error(`No object with id "${id}"`); return n; };
  const boundsOf = (ids: string | string[]): Rect | null => { const l = Array.isArray(ids) ? ids : [ids]; const b = l.length ? selectionBounds(s, l) : null; return b ? { ...b } : null; };
  /** Put a page-space matrix on top of an object's placement. */
  const applyMatrix = (id: string, M: Mat) => {
    const n = need(id), P = s.parentWorld(id), W = s.worldMatrix(id);
    // New world = M·W; local = P⁻¹·M·W, keeping the pivot where it was in the object's own space.
    s.update(id, { transform: matrixToTransform(multiply(invert(P), multiply(M, W)), n.transform.pivotX, n.transform.pivotY) }, true);
  };
  /** Which paints a color helper touches (default: fills, strokes and text letter colors). */
  type Which = { fill?: boolean; stroke?: boolean };
  /** Every object at and inside `id` that has paints (images have none). */
  const leaves = (id: string, f: (n: VNode) => void) => {
    const walk = (nid: string) => { const n = s.get(nid) as VNode | undefined; if (!n) return; if ('children' in n) (n.children as string[]).forEach(walk); if (n.type !== 'image') f(n); };
    walk(id);
  };
  const mapColors = (id: string, f: (hex: string) => string, w: Which = {}) => {
    const fill = w.fill !== false, stroke = w.stroke !== false;
    leaves(id, (n) => {
      const style: Style = { ...n.style, fill: fill ? mapPaint(n.style.fill, f) : n.style.fill, stroke: stroke ? mapPaint(n.style.stroke, f) : n.style.stroke };
      if (stroke && n.style.strokes?.length) style.strokes = n.style.strokes.map((x) => ({ ...x, paint: mapPaint(x.paint, f) }));
      const patch: Partial<VNode> = { style };
      if (fill && n.type === 'text' && n.runs?.length) (patch as Partial<TextNode>).runs = n.runs.map((r) => (r.color ? { ...r, color: f(r.color) } : r));
      s.update(n.id, patch, true);
    });
  };
  const listColors = (ids: string | string[], w: Which = {}) => {
    const out = new Map<string, number>(), fill = w.fill !== false, stroke = w.stroke !== false;
    for (const id of Array.isArray(ids) ? ids : [ids]) leaves(id, (n) => {
      if (fill) { paintColors(n.style.fill, out); if (n.type === 'text') n.runs?.forEach((r) => { if (r.color) out.set(r.color.toLowerCase(), (out.get(r.color.toLowerCase()) ?? 0) + 1); }); }
      if (stroke) { paintColors(n.style.stroke, out); n.style.strokes?.forEach((x) => { if (!x.hidden) paintColors(x.paint, out); }); }
    });
    return [...out].sort((a, b) => b[1] - a[1]).map(([color, count]) => ({ color: color.slice(0, 7), count }));
  };
  const vf = {
    version: EXT_API_VERSION,
    /** Add a command (Extensions › Custom › menu › name). */
    register(c: { id: string; name: string; menu?: string; description?: string; needsSelection?: boolean; run: () => void | Promise<void> }) {
      if (!c || typeof c.run !== 'function' || !c.name) throw new Error('vf.register needs at least { id, name, run }');
      const id = builtin?.[c.id] ?? `ext.user.${extId}.${String(c.id || c.name).replace(/[^\w-]+/g, '-')}`;
      EXT.commands = EXT.commands.filter((x) => x.id !== id);
      // Built-in extensions (written with this same API) get the app's own command ids and menus.
      if (!builtin) EXT.commands.push({ id, name: c.name, menu: c.menu, description: c.description, needsSelection: c.needsSelection, ext: extId, run: c.run });
      keys.register({ id, label: c.name, cat: 'Extensions', run: () => { void runSafe(c.name, c.run); }, enabled: c.needsSelection ? () => s.selection.length > 0 : undefined });
    },
    // ── document and selection
    doc: () => ({ width: s.doc.width, height: s.doc.height, name: s.doc.name, unit: ed.unit }),
    selection: () => topLevelSelection(s),
    /** Back-to-front order (paint order) of some ids. */
    order: (ids: string[]) => byPaintOrder(s, ids),
    select: (ids: string[]) => { s.setSelection(ids.filter((id) => s.get(id))); },
    node: (id: string) => copy(s.get(id) ?? null),
    children: (id: string | null) => [...s.childrenOf(id)],
    parent: (id: string) => need(id).parent,
    /** The current layer (new objects go there by default). */
    layer: () => s.insertionParent(),
    all: () => s.orderedIds(),
    // ── changes (not committed until vf.commit)
    update: (id: string, patch: Record<string, unknown>) => {
      const n = need(id), p = { ...patch } as Record<string, unknown>;
      if (p.style) p.style = { ...n.style, ...(p.style as object) };
      if (p.transform) p.transform = { ...n.transform, ...(p.transform as object) };
      if (typeof p.d === 'string') p.d = parsePathData(p.d);
      s.update(id, p as Partial<VNode>, true);
      s.emit('change');
    },
    create: (type: string, props: Record<string, unknown> = {}, parent?: string | null, index?: number) => {
      const p = { ...props } as Record<string, unknown>;
      if (typeof p.d === 'string') p.d = parsePathData(p.d);
      const style = p.style as Partial<Style> | undefined;
      delete p.x; delete p.y; delete p.style;
      const node = createNode({ ...p, type } as Partial<VNode> & { type: VNode['type'] });
      if (style) node.style = { ...node.style, ...style } as Style;
      s.insert(node, parent === undefined ? s.insertionParent() : parent, index);
      // x, y are page coordinates: through the parent's placement.
      if (props.x !== undefined || props.y !== undefined) {
        const q = invert(s.parentWorld(node.id)), x = Number(props.x ?? 0), y = Number(props.y ?? 0);
        s.update(node.id, { transform: { ...node.transform, x: q[0] * x + q[2] * y + q[4], y: q[1] * x + q[3] * y + q[5] } }, true);
      }
      centerPivot(s, node.id);
      s.emit('structure'); s.emit('change');
      return node.id;
    },
    /** Data kept on an object under a key (a plain copy), or undefined. */
    data: (id: string, key: string) => copy(need(id).data?.[key]),
    /** Keep JSON-safe data on an object under a key (undefined removes it): saved with the document, undone with it. */
    setData: (id: string, key: string, value: unknown) => {
      const n = need(id), d = { ...(n.data ?? {}) };
      if (value === undefined) delete d[key]; else d[key] = copy(value);
      s.update(id, { data: Object.keys(d).length ? d : undefined } as Partial<VNode>, true);
    },
    /** A copy of an object (and everything inside it), just above it in the same place; returns the copy's id. */
    duplicate: (id: string) => { const n = need(id); const c = cloneSubtree(s, id, n.parent, indexInParent(s, id) + 1); s.emit('structure'); s.emit('change'); return c; },
    remove: (id: string) => { if (s.get(id)) { s.remove(id); s.emit('structure'); s.emit('change'); } },
    move: (id: string, parent: string | null, index?: number) => { need(id); s.move(id, parent, index); s.emit('structure'); s.emit('change'); },
    group: (ids: string[], name = 'Group') => {
      const l = byPaintOrder(s, ids.filter((id) => s.get(id)));
      if (!l.length) throw new Error('vf.group needs at least one object');
      const top = s.get(l[l.length - 1])!;
      const g = createNode({ type: 'group', name }) as GroupNode;
      s.insert(g, top.parent, s.childrenOf(top.parent).indexOf(top.id) + 1);
      for (const id of l) s.move(id, g.id);
      // Its rotation center in its middle (not wherever its origin happens to be).
      centerPivot(s, g.id);
      s.emit('structure'); s.emit('change');
      return g.id;
    },
    // ── geometry (page coordinates)
    bounds: boundsOf,
    translate: (id: string, dx: number, dy: number) => { applyMatrix(id, [1, 0, 0, 1, dx, dy]); s.emit('change'); },
    /** Scale around a page point (default: the object's center). */
    scale: (id: string, sx: number, sy = sx, about?: { x: number; y: number }) => {
      const b = boundsOf(id); if (!b) return;
      const c = about ?? { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      applyMatrix(id, [sx, 0, 0, sy, c.x - sx * c.x, c.y - sy * c.y]); s.emit('change');
    },
    rotate: (id: string, deg: number, about?: { x: number; y: number }) => {
      const b = boundsOf(id); if (!b) return;
      const c = about ?? { x: b.x + b.w / 2, y: b.y + b.h / 2 }, a = (deg * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
      applyMatrix(id, [co, si, -si, co, c.x - co * c.x + si * c.y, c.y - si * c.x - co * c.y]); s.emit('change');
    },
    /** Scale (keeping proportions) and center an object inside a page box, `pad` px in from its edges. */
    fit: (id: string, box: Rect, pad = 0) => {
      const b = boundsOf(id); if (!b) return;
      const k = Math.min((box.w - pad * 2) / Math.max(b.w, 1e-6), (box.h - pad * 2) / Math.max(b.h, 1e-6));
      applyMatrix(id, [k, 0, 0, k, box.x + box.w / 2 - (b.x + b.w / 2) * k, box.y + box.h / 2 - (b.y + b.h / 2) * k]); s.emit('change');
    },
    applyMatrix: (id: string, m: number[]) => { applyMatrix(id, m as Mat); s.emit('change'); },
    path: {
      parse: (d: string) => parsePathData(d),
      toSVG: (d: unknown) => pathToSVG(d as never),
      /**
       * Boolean of objects (page space, everything they paint): 'union', 'subtract' (the bottom one minus the rest),
       * 'intersect', 'exclude'. A new path above the topmost, with the bottom one's look; `keep: false` removes the
       * inputs. Returns its id, or null when nothing is left.
       */
      boolean: (op: string, ids: string[], o: { keep?: boolean; stroke?: boolean; name?: string } = {}) => {
        const l = byPaintOrder(s, ids.filter((id) => s.get(id)));
        if (!l.length) throw new Error('vf.path.boolean needs objects');
        if (!['union', 'subtract', 'intersect', 'exclude'].includes(op)) throw new Error(`Unknown boolean "${op}"`);
        const e = engine(), regs = l.map((id) => artRegion(s, id, { stroke: o.stroke === true }));
        let acc = regs[0];
        if (op === 'subtract') { let cut: RingSet = []; for (const r of regs.slice(1)) cut = e.boolean('union', cut, 1, r, 1); acc = e.boolean('subtract', acc, 1, cut, 1); }
        else for (const r of regs.slice(1)) acc = e.boolean(op as 'union', acc, 1, r, 1);
        const top = s.get(l[l.length - 1])!, base = s.get(l[0])!;
        const id = pathFromRegion(s, acc, top.parent, indexInParent(s, top.id) + 1, base.style, o.name ?? 'Path');
        if (o.keep === false) for (const x of l) if (s.get(x)) s.remove(x);
        s.emit('structure'); s.emit('change');
        return id;
      },
      /**
       * A new path: the outline of everything the objects paint (strokes and text too; `stroke: false` leaves strokes
       * out), grown (or with a negative distance shrunk) by `distance` px with round corners. It goes just below the
       * lowest of them (`above: true`: above the topmost), with `style` merged into its look. Returns its id or null.
       */
      offset: (ids: string | string[], distance: number, o: { stroke?: boolean; above?: boolean; style?: Partial<Style>; name?: string } = {}) => {
        const l = byPaintOrder(s, (Array.isArray(ids) ? ids : [ids]).filter((id) => s.get(id)));
        if (!l.length) throw new Error('vf.path.offset needs objects');
        const R = artRegion(s, l, { stroke: o.stroke });
        const grown = distance ? engine().offset(R, 1, distance) : R;
        const at = s.get(o.above ? l[l.length - 1] : l[0])!;
        const st = { ...createNode({ type: 'path' }).style, fill: { type: 'solid', color: '#ffffff', alpha: 1 }, stroke: { type: 'none' }, ...(o.style ?? {}) } as Style;
        const id = pathFromRegion(s, grown, at.parent, indexInParent(s, at.id) + (o.above ? 1 : 0), st, o.name ?? 'Offset');
        s.emit('structure'); s.emit('change');
        return id;
      },
      /**
       * A new path: what the objects cover while sliding (dx, dy) page px — a long shadow or the side of an extrusion.
       * Below the lowest of them by default; options as for offset. Returns its id or null.
       */
      sweep: (ids: string | string[], dx: number, dy: number, o: { stroke?: boolean; above?: boolean; style?: Partial<Style>; name?: string } = {}) => {
        const l = byPaintOrder(s, (Array.isArray(ids) ? ids : [ids]).filter((id) => s.get(id)));
        if (!l.length) throw new Error('vf.path.sweep needs objects');
        const R = sweepRegion(artRegion(s, l, { stroke: o.stroke }), dx, dy);
        const at = s.get(o.above ? l[l.length - 1] : l[0])!;
        const st = { ...createNode({ type: 'path' }).style, fill: { type: 'solid', color: '#000000', alpha: 1 }, stroke: { type: 'none' }, ...(o.style ?? {}) } as Style;
        const id = pathFromRegion(s, R, at.parent, indexInParent(s, at.id) + (o.above ? 1 : 0), st, o.name ?? 'Sweep');
        s.emit('structure'); s.emit('change');
        return id;
      },
    },
    // ── colors
    colors: {
      /** Every color of an object (and what's inside it) through `fn(hex) → hex`: fills, strokes, gradients, letters. */
      map: (id: string, fn: (hex: string) => string, which?: { fill?: boolean; stroke?: boolean }) => { mapColors(id, (c) => { const o = fn(c); return typeof o === 'string' && /^#[0-9a-f]{3,8}$/i.test(o) ? o : c; }, which); s.emit('change'); },
      /** The colors used at and inside some objects, most used first: `[{ color, count }]`. */
      list: (ids: string | string[], which?: { fill?: boolean; stroke?: boolean }) => listColors(ids, which),
      hsv: (hex: string) => hexToHsv(hex),
      fromHsv: (hh: number, ss: number, vv: number) => hsvToHex(hh, ss, vv),
      /** Turn the hue (degrees) and move saturation / value / lightness (relative −100…100) of one color. */
      shift: (hex: string, d: { h?: number; s?: number; v?: number; l?: number }, colorize = false) => shiftHsv(hex, d ?? {}, !!colorize),
      gray: (hex: string) => { const [r, g, b] = hexToRgb(hex), y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b); return rgbToHex(y, y, y); },
      hsl: (hex: string) => { const [r, g, b] = hexToRgb(hex); const [hh, ss, ll] = rgbToHsl(r, g, b); return { h: hh, s: ss, l: ll }; },
      fromHsl: (hh: number, ss: number, ll: number) => rgbToHex(...hslToRgb(hh, ss, ll)),
      rgb: (hex: string) => { const [r, g, b] = hexToRgb(hex); return { r, g, b }; },
      fromRgb: (r: number, g: number, b: number) => rgbToHex(r, g, b),
    },
    // ── history
    commit: (label = 'Extension') => { centerNewPivots(s, s.newSinceCommit()); s.emit('change'); s.commit(label); ed.requestRender(); },
    revert: () => { s.revert(); ed.requestRender(); },
    // ── app
    toast: (msg: string) => toast(String(msg)),
    /** Run one of the app's commands by id (see vf.commands()). */
    run: (actionId: string) => keys.run(actionId),
    commands: () => [...keys.actions.entries()].map(([id, a]) => ({ id, label: a.label })),
    /** A PNG (Blob) of some objects, `scale` × their size. */
    png: async (ids: string[], scale = 1) => { const r = renderRaster(ed, { ids, scale, bleed: true }); return r ? encodePNG(r.pixels, r.width, r.height) : null; },
    download: (data: Blob | string, name: string) => download(data, safeName(name)),
    ui: {
      /**
       * A dialog of fields (the app's own inputs: see docs/EXTENSIONS.md for every field type). `run(values)` is called
       * on OK — and, with `live: true`, on every change for a preview (changes are reverted before each call and
       * committed on OK as one undo step). Returns the form's controller (get / set values, close).
       */
      dialog: (o: DialogSpec) => extDialog(ed, o),
      /**
       * A tool window (dockable like the app's panels) that stays open: every change calls `onChange(values, key)`,
       * and what it changed on the canvas becomes one undo step when the change is done (the end of a drag).
       */
      panel: (o: PanelSpec) => extPanel(ed, o),
      /** Ask yes / no. */
      confirm: (message: string, o: { title?: string; okLabel?: string; cancelLabel?: string; danger?: boolean } = {}) => askConfirm(message, o),
      /** Ask for a line of text (null when cancelled). */
      prompt: (title: string, label = '', value = '') => askPrompt(ed, title, label, value),
      /** Show a message with an OK button. */
      alert: (message: string, title = 'Extension') => askConfirm(message, { title, okLabel: 'OK', cancelLabel: '' }).then(() => undefined),
      /** A context menu at the pointer: resolves with the picked item's `id` (null when dismissed). */
      menu: (items: ({ id: string; label: string; icon?: string; checked?: boolean; disabled?: boolean } | null)[]) => new Promise<string | null>((resolve) => {
        let done = false;
        const fin = (v: string | null) => { if (!done) { done = true; resolve(v); } };
        contextMenu(lastPointer.x, lastPointer.y, items.map((x) => (x ? { label: x.label, icon: (x.icon && x.icon in ICONS ? x.icon : undefined) as IconName | undefined, check: x.checked, disabled: x.disabled, run: () => fin(x.id) } : null)));
        setTimeout(() => { const off = () => { setTimeout(() => fin(null), 0); window.removeEventListener('pointerdown', off, true); }; window.addEventListener('pointerdown', off, true); }, 0);
      }),
      /** The names of the app's icons (for `icon` on fields, options, buttons and menu items). */
      icons: () => Object.keys(ICONS),
      toast: (msg: string) => toast(String(msg)),
    },
  };
  return vf;
}
export type VF = ReturnType<typeof makeApi>;
/** The same `vf` object extensions get (tests and the console use it as `window.vectorforge.ext`). */
export const extApi = (ed: Editor, keys: Keymap) => makeApi(ed, keys, 'console');

async function runSafe(name: string, f: () => void | Promise<void>) {
  try { await f(); }
  catch (e) { toast(`${name}: ${(e as Error).message ?? e}`, 'error'); console.error(e); }
}

export interface DialogSpec {
  title: string; fields: ExtField[]; okLabel?: string; cancelLabel?: string; live?: boolean; wide?: boolean; icon?: string;
  /** Extra buttons left of Cancel: `run(values, ui)`. */
  buttons?: { label: string; icon?: string; run: (v: Record<string, unknown>, ui: FormController) => void | Promise<void> }[];
  /** Any change (after `live`'s preview). */
  onChange?: (v: Record<string, unknown>, key: string, ui: FormController) => void;
  run: (v: Record<string, unknown>) => void | Promise<void>;
  /** After OK has kept the result (once, not on previews). */
  onOk?: (v: Record<string, unknown>) => void;
  /**
   * `run` sets things rather than shifting them, so running it again on its own result changes nothing more. When a
   * live preview was kept (you worked elsewhere) and other edits followed, the window then goes on from its values
   * instead of starting over from the first ones.
   */
  absolute?: boolean;
}
interface PanelSpec {
  title: string; fields: ExtField[]; icon?: string; wide?: boolean;
  onChange?: (v: Record<string, unknown>, key: string, final: boolean, ui: FormController) => void | Promise<void>;
  /** Called once when the window closes. */
  onClose?: (v: Record<string, unknown>) => void;
}

/** Where the pointer last was (menus open there). */
const lastPointer = { x: 200, y: 200 };
if (typeof window !== 'undefined') window.addEventListener('pointerdown', (e) => { lastPointer.x = e.clientX; lastPointer.y = e.clientY; }, true);

/** `vf.ui.dialog`: the fields as the app's components, OK / Cancel, optional live preview. Built-in extensions use it too. */
export function extDialog(ed: Editor, o: DialogSpec): FormController {
  const s = ed.store, values: Record<string, unknown> = {};
  let kept = false;
  // At most one preview per frame (a slider drag sends a change per pixel); `flush` runs a waiting one at once.
  let raf = 0;
  const previewNow = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } if (!o.live) return; s.revert(); void runSafe(o.title, () => o.run({ ...values })); ed.requestRender(); };
  const preview = () => { if (!o.live || raf) return; raf = requestAnimationFrame(() => { raf = 0; previewNow(); }); };
  const flush = () => { if (raf) previewNow(); };
  const drop = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } };
  const form = buildForm(ed, o.fields ?? [], values, (key) => { preview(); try { o.onChange?.(values, key, form.ui); } catch (e) { console.error(e); } }, () => close());
  // The newest dialog's controller, for the end-to-end tests.
  (globalThis as { __vfLastDialog?: FormController }).__vfLastDialog = form.ui;
  const body = h('div', { class: `ib form xf-dialog${o.wide ? ' wide' : ''}` }, form.el,
    h('div', { class: 'row xf-buttons' },
      ...(o.buttons ?? []).map((b) => h('button', { class: 'btn', type: 'button', onclick: async () => { await runSafe(o.title, () => b.run(values, form.ui)); form.ui.refresh(); } }, b.icon && b.icon in ICONS ? svgIcon(ICONS[b.icon as IconName], 12) : null, b.label)),
      h('span', { class: 'spacer' }),
      o.cancelLabel === '' ? null : h('button', { class: 'btn', onclick: () => close() }, o.cancelLabel ?? 'Cancel'),
      h('button', { class: 'btn primary', onclick: async () => { drop(); s.revert(); await runSafe(o.title, () => o.run({ ...values })); kept = true; centerNewPivots(s, s.newSinceCommit()); s.emit('change'); s.commit(o.title); ed.requestRender(); try { o.onOk?.({ ...values }); } catch (e) { console.error(e); } close(); } }, o.okLabel ?? 'OK')));
  // Kept after working elsewhere and buried under other edits: the values go back to where they started.
  const initial = JSON.parse(JSON.stringify(values)) as Record<string, unknown>;
  const rebase = () => { if (o.absolute) { previewNow(); return; } for (const k of Object.keys(values)) delete values[k]; Object.assign(values, JSON.parse(JSON.stringify(initial))); form.ui.refresh(); previewNow(); };
  const close = modal(o.title, body, { wide: o.wide, icon: (o.icon && o.icon in ICONS ? o.icon : undefined) as IconName | undefined, onClose: () => { drop(); if (!kept) { s.revert(); ed.requestRender(); } }, preview: o.live ? { pause: () => { drop(); s.revert(); ed.requestRender(); }, resume: previewNow, rebase, flush } : undefined });
  preview();
  return form.ui;
}

/** `vf.ui.panel`: a window that stays open; each finished change is one undo step. */
function extPanel(ed: Editor, o: PanelSpec): FormController {
  const s = ed.store, values: Record<string, unknown> = {};
  const form = buildForm(ed, o.fields ?? [], values, (key, final) => {
    void runSafe(o.title, async () => { await o.onChange?.(values, key, final, form.ui); if (final) { centerNewPivots(s, s.newSinceCommit()); s.commit(o.title); } else s.emit('change'); ed.requestRender(); });
  }, () => close());
  const close = modal(o.title, h('div', { class: `ib form xf-panel${o.wide ? ' wide' : ''}` }, form.el), { wide: o.wide, multi: true, resizable: true, icon: (o.icon && o.icon in ICONS ? o.icon : undefined) as IconName | undefined, onClose: () => { s.commit(o.title); o.onClose?.(values); } });
  return form.ui;
}

export function askConfirm(message: string, o: { title?: string; okLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    let answer = false;
    const body = h('div', { class: 'ib form' }, h('p', { class: 'xf-message' }, message),
      h('div', { class: 'row' }, h('span', { class: 'spacer' }),
        o.cancelLabel === '' ? null : h('button', { class: 'btn', onclick: () => close() }, o.cancelLabel ?? 'Cancel'),
        h('button', { class: `btn ${o.danger ? 'danger' : 'primary'}`, onclick: () => { answer = true; close(); } }, o.okLabel ?? 'OK')));
    const close = modal(o.title ?? 'Extension', body, { multi: true, onClose: () => resolve(answer) });
  });
}

function askPrompt(ed: Editor, title: string, label: string, value: string): Promise<string | null> {
  return new Promise((resolve) => {
    let answer: string | null = null;
    const values: Record<string, unknown> = { v: value };
    const form = buildForm(ed, [{ type: 'text', key: 'v', label, value }], values, () => {}, () => close());
    const ok = () => { answer = String(values.v ?? ''); close(); };
    form.el.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    const body = h('div', { class: 'ib form' }, form.el, h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: ok }, 'OK')));
    const close = modal(title, body, { multi: true, onClose: () => resolve(answer) });
    setTimeout(() => form.el.querySelector('input')?.focus(), 30);
  });
}

// ───────────── loading ─────────────

let ctx: { ed: Editor; keys: Keymap } | null = null;

/** Run one stored extension's code (its commands register themselves). */
function load(x: StoredExtension) {
  if (!ctx) return;
  // Its old commands go first.
  for (const c of EXT.commands.filter((c) => c.ext === x.id)) ctx.keys.actions.delete(c.id);
  EXT.commands = EXT.commands.filter((c) => c.ext !== x.id);
  EXT.errors.delete(x.id);
  if (!x.enabled) return;
  try {
    // The extension's code sees `vf` and nothing of the app's modules (it's still ordinary page JavaScript).
    new Function('vf', `"use strict";\n${x.code}\n//# sourceURL=vf-extension-${x.id}.js`)(makeApi(ctx.ed, ctx.keys, x.id));
  } catch (e) {
    EXT.errors.set(x.id, (e as Error).message ?? String(e));
    console.error(`Extension "${x.name}"`, e);
  }
}

export function installUserExtensions(ed: Editor, keys: Keymap) {
  ctx = { ed, keys };
  for (const b of BUILTIN) {
    try { new Function('vf', `"use strict";\n${b.code}`)(makeApi(ed, keys, 'builtin', b.ids)); } catch (e) { console.error('Built-in extension', e); }
  }
  EXT.list = loadList();
  for (const x of EXT.list) load(x);
}

export function addExtension(code: string, name = extName(code)): StoredExtension {
  const x: StoredExtension = { id: uid('x'), name, code, enabled: true };
  EXT.list.push(x); saveList(); load(x);
  return x;
}
export function updateExtension(id: string, patch: Partial<StoredExtension>) {
  const x = EXT.list.find((e) => e.id === id); if (!x) return;
  Object.assign(x, patch); saveList(); load(x);
}
export function removeExtension(id: string) {
  const x = EXT.list.find((e) => e.id === id); if (!x) return;
  x.enabled = false; load(x);
  EXT.list = EXT.list.filter((e) => e.id !== id); saveList();
}

/** Extensions › Custom: Manage…, then each command, grouped by its `menu`. */
export function customMenu(): (string | null | { label: string; sub: (string | null)[] })[] {
  const out: (string | null | { label: string; sub: (string | null)[] })[] = ['ext.manage'];
  if (EXT.commands.length) out.push(null);
  const groups = new Map<string, string[]>();
  for (const c of EXT.commands) { if (c.menu) { groups.set(c.menu, [...(groups.get(c.menu) ?? []), c.id]); } else out.push(c.id); }
  for (const [label, sub] of groups) out.push({ label, sub });
  return out;
}

// ───────────── the manager ─────────────

const SAMPLE = `// @name Hello Squares
// A sample extension: puts a row of squares under the selection.
vf.register({
  id: 'hello-squares',
  name: 'Row of Squares…',
  menu: 'Samples',
  run() {
    vf.ui.dialog({
      title: 'Row of Squares',
      live: true,
      fields: [
        { key: 'count', label: 'Count', type: 'number', value: 5, min: 1, max: 50, integer: true },
        { key: 'size', label: 'Size', type: 'number', value: 40, min: 1, suffix: 'px' },
        { key: 'color', label: 'Color', type: 'color', value: '#4c8dff' },
      ],
      run(v) {
        const b = vf.bounds(vf.selection()) ?? { x: 0, y: 0, w: 0, h: 0 };
        for (let i = 0; i < v.count; i++) {
          vf.create('rect', { w: v.size, h: v.size, x: b.x + i * (v.size + 8), y: b.y + b.h + 16,
            style: { fill: { type: 'solid', color: v.color, alpha: 1 }, stroke: { type: 'none' } } });
        }
      },
    });
  },
});
`;

/** A code editor window: the shared CodeEditor (line numbers, colors, Format), Save with Ctrl+S. */
function codeEditor(title: string, text: string, onSave: ((t: string) => void) | null, lang: CodeLang = 'js') {
  const ed = new CodeEditor({ value: text, lang, readOnly: !onSave, toolbar: true, minHeight: 380, cls: 'ux-code', onSave: onSave ? (t) => { onSave(t); close(); } : undefined });
  const body = h('div', { class: 'ux-ed' }, ed.el,
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => { void navigator.clipboard?.writeText(ed.value).then(() => toast('Copied')); } }, svgIcon(ICONS.copy, 12), 'Copy'),
      h('span', { class: 'hint' }, onSave ? 'Tab indents · Ctrl+/ comments · Ctrl+D duplicates · Alt+↑↓ moves lines · Ctrl+Shift+F formats' : ''),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => close() }, onSave ? 'Cancel' : 'Close'),
      onSave ? h('button', { class: 'btn primary', title: 'Save and reload the extension (Ctrl+S)', onclick: () => { onSave(ed.value); close(); } }, 'Save') : null));
  const close = modal(title, body, { wide: true, resizable: true });
  setTimeout(() => ed.focus(), 0);
}

export function extensionsManager(ed: Editor) {
  void ed;
  const list = h('div', { class: 'ux-list' });
  const draw = () => {
    list.replaceChildren(...(EXT.list.length ? EXT.list.map((x) => {
      const on = h('input', { type: 'checkbox', title: 'Load this extension' }); on.checked = x.enabled;
      on.onchange = () => { updateExtension(x.id, { enabled: on.checked }); draw(); };
      const cmds = EXT.commands.filter((c) => c.ext === x.id), err = EXT.errors.get(x.id);
      const btn = (icon: keyof typeof ICONS, title: string, fn: () => void) => h('button', { class: 'icon-btn small', title, onclick: fn }, svgIcon(ICONS[icon], 13));
      return h('div', { class: `ux-row${err ? ' err' : ''}` },
        h('label', { class: 'check' }, on),
        h('div', { class: 'ux-main' }, h('b', {}, x.name),
          h('span', { class: 'ux-sub' }, err ? `Error: ${err}` : x.enabled ? (cmds.length ? cmds.map((c) => c.name).join(' · ') : 'No commands registered') : 'Off')),
        btn('edit', 'Edit the code', () => codeEditor(`Edit — ${x.name}`, x.code, (t) => { updateExtension(x.id, { code: t, name: extName(t) }); draw(); })),
        btn('download', 'Export as a .js file', () => download(x.code, `${safeName(x.name)}.vfext.js`, 'text/javascript')),
        btn('trash', 'Remove', () => { void askConfirm(`Remove “${x.name}”? Its code is deleted from VectorForge and its commands leave the Extensions menu. This can't be undone — export it first if you may want it back.`, { title: 'Remove extension', okLabel: 'Remove', danger: true }).then((yes) => { if (yes) { removeExtension(x.id); draw(); } }); }));
    }) : [h('p', { class: 'hint' }, 'No custom extensions yet. Write one (New…), import a .js file, or copy the AI prompt and ask an assistant to write one for you.')]));
  };
  draw();
  const body = h('div', { class: 'ux' },
    h('p', { class: 'hint' }, 'Extensions are small JavaScript files that add commands to Extensions › Custom. They can do anything the app can, so only add code you trust.'),
    list,
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => codeEditor('New extension', SAMPLE, (t) => { addExtension(t); draw(); }) }, 'New…'),
      h('button', { class: 'btn', onclick: async () => { const files = await pickFile('.js,.txt,text/javascript', true); for (const f of files) { const t = await f.text(); addExtension(t, extName(t) === 'Extension' ? f.name.replace(/(\.vfext)?\.js$/i, '') : extName(t)); } draw(); } }, 'Import file…'),
      h('button', { class: 'btn', title: 'Add an example extension that comes with the app', onclick: (e: MouseEvent) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        contextMenu(r.left, r.bottom + 2, [...EXAMPLES.map((x) => ({ label: x.name, run: () => { addExtension(x.code); draw(); } })), ...(SAMPLE ? [{ label: 'Row of Squares (the New… sample)', run: () => { addExtension(SAMPLE); draw(); } }] : [])]);
      } }, 'Add example'),
      h('button', { class: 'btn', title: 'Paste an extension’s code from the clipboard', onclick: async () => { const t = await navigator.clipboard?.readText().catch(() => ''); if (t?.includes('vf.register')) { addExtension(t); draw(); } else toast('The clipboard has no extension code (it should call vf.register)'); } }, 'Paste'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', title: 'See the build instructions for AI assistants', onclick: () => codeEditor('Extension build instructions (for AI assistants)', EXTENSION_PROMPT, null, 'markdown') }, 'View AI prompt'),
      h('button', { class: 'btn primary', title: 'Copy the build instructions, then paste them into Gemini, ChatGPT, Claude… with what you want the extension to do', onclick: () => { void navigator.clipboard?.writeText(EXTENSION_PROMPT).then(() => toast('AI prompt copied — paste it into your assistant, then describe the extension you want')); } }, svgIcon(ICONS.copy, 12), 'Copy AI prompt')));
  modal('Manage Extensions', body, { wide: true });
}
