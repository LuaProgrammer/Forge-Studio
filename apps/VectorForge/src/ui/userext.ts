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
import { byPaintOrder, topLevelSelection } from '../core/commands';
import { selectionBounds } from '../core/geometry/compute';
import { parsePathData } from '../core/geometry/svgpath';
import { pathToSVG } from '../core/geometry/path';
import { createNode, uid } from '../core/model/factory';
import type { GroupNode, Style, TextNode, VNode } from '../core/model/types';
import { invert, matrixToTransform, multiply, type Mat, type Rect } from '../core/math/matrix';
import { hexToRgb, rgbToHex } from '../core/renderer/paint';
import { hslToRgb, rgbToHsl } from './colormath';
import { mapPaint } from './recolor';
import { renderRaster } from '../io/png-export';
import { encodePNG } from '../io/png-encode';
import { download, pickFile, safeName } from '../io/download';
import { modal } from './dialogs';
import { contextMenu } from './ctxmenu';
import { NumberBox } from './components/numbox';
import { Dropdown } from './components/dropdown';
import { ColorInput } from './components/colorinput';
import { colorHost } from './components/painthost';
import { h, svgIcon, toast } from './dom';
import { ICONS } from './icons';
import type { Keymap } from './keymap';
import PROMPT from '../../docs/EXTENSIONS.md?raw';
import OBJECT_WRAPPER from '../../docs/examples/object-wrapper.vfext.js?raw';

/** Examples that come with the app (Manage Extensions › Add example). */
export const EXAMPLES: { name: string; code: string }[] = [{ name: 'Object Wrapper & Whiten (from Inkscape)', code: OBJECT_WRAPPER }];

export const EXT_API_VERSION = 1;
export const EXTENSION_PROMPT: string = PROMPT;

/** A stored extension (its source and whether it loads). */
export interface StoredExtension { id: string; name: string; code: string; enabled: boolean }
/** A command an extension registered. */
export interface ExtCommand { id: string; name: string; menu?: string; description?: string; needsSelection?: boolean; run: () => void | Promise<void>; ext: string }
/** One field of `vf.ui.dialog`. */
export interface ExtField {
  key: string; label: string;
  type: 'number' | 'text' | 'select' | 'color' | 'check';
  value?: unknown; min?: number; max?: number; step?: number; suffix?: string;
  options?: ([string, string] | string)[];
  title?: string;
}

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

function makeApi(ed: Editor, keys: Keymap, extId: string) {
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
  const mapColors = (id: string, f: (hex: string) => string) => {
    const walk = (nid: string) => {
      const n = s.get(nid) as VNode | undefined;
      if (!n) return;
      if ('children' in n) (n.children as string[]).forEach(walk);
      if (n.type === 'image') return;
      const style: Style = { ...n.style, fill: mapPaint(n.style.fill, f), stroke: mapPaint(n.style.stroke, f) };
      const patch: Partial<VNode> = { style };
      if (n.type === 'text' && n.runs?.length) (patch as Partial<TextNode>).runs = n.runs.map((r) => (r.color ? { ...r, color: f(r.color) } : r));
      s.update(nid, patch, true);
    };
    walk(id);
  };
  const vf = {
    version: EXT_API_VERSION,
    /** Add a command (Extensions › Custom › menu › name). */
    register(c: { id: string; name: string; menu?: string; description?: string; needsSelection?: boolean; run: () => void | Promise<void> }) {
      if (!c || typeof c.run !== 'function' || !c.name) throw new Error('vf.register needs at least { id, name, run }');
      const id = `ext.user.${extId}.${String(c.id || c.name).replace(/[^\w-]+/g, '-')}`;
      EXT.commands = EXT.commands.filter((x) => x.id !== id);
      EXT.commands.push({ id, name: c.name, menu: c.menu, description: c.description, needsSelection: c.needsSelection, ext: extId, run: c.run });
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
      s.emit('structure'); s.emit('change');
      return node.id;
    },
    remove: (id: string) => { if (s.get(id)) { s.remove(id); s.emit('structure'); s.emit('change'); } },
    move: (id: string, parent: string | null, index?: number) => { need(id); s.move(id, parent, index); s.emit('structure'); s.emit('change'); },
    group: (ids: string[], name = 'Group') => {
      const l = byPaintOrder(s, ids.filter((id) => s.get(id)));
      if (!l.length) throw new Error('vf.group needs at least one object');
      const top = s.get(l[l.length - 1])!;
      const g = createNode({ type: 'group', name }) as GroupNode;
      s.insert(g, top.parent, s.childrenOf(top.parent).indexOf(top.id) + 1);
      for (const id of l) s.move(id, g.id);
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
    path: { parse: (d: string) => parsePathData(d), toSVG: (d: unknown) => pathToSVG(d as never) },
    // ── colors
    colors: {
      /** Every color of an object (and what's inside it) through `fn(hex) → hex`: fills, strokes, gradients, letters. */
      map: (id: string, fn: (hex: string) => string) => { mapColors(id, fn); s.emit('change'); },
      gray: (hex: string) => { const [r, g, b] = hexToRgb(hex), y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b); return rgbToHex(y, y, y); },
      hsl: (hex: string) => { const [r, g, b] = hexToRgb(hex); const [hh, ss, ll] = rgbToHsl(r, g, b); return { h: hh, s: ss, l: ll }; },
      fromHsl: (hh: number, ss: number, ll: number) => rgbToHex(...hslToRgb(hh, ss, ll)),
      rgb: (hex: string) => { const [r, g, b] = hexToRgb(hex); return { r, g, b }; },
      fromRgb: (r: number, g: number, b: number) => rgbToHex(r, g, b),
    },
    // ── history
    commit: (label = 'Extension') => { s.emit('change'); s.commit(label); ed.requestRender(); },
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
       * A dialog of fields (the app's own inputs). `run(values)` is called on OK — and, with `live: true`, on every
       * change for a preview (changes are reverted before each call and committed on OK as one undo step).
       */
      dialog: (o: { title: string; fields: ExtField[]; okLabel?: string; live?: boolean; run: (v: Record<string, unknown>) => void | Promise<void> }) => extDialog(ed, o),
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

/** `vf.ui.dialog`: the fields as the app's components, OK / Cancel, optional live preview. */
function extDialog(ed: Editor, o: { title: string; fields: ExtField[]; okLabel?: string; live?: boolean; run: (v: Record<string, unknown>) => void | Promise<void> }) {
  const s = ed.store, values: Record<string, unknown> = {};
  let kept = false;
  const preview = () => { if (!o.live) return; s.revert(); void runSafe(o.title, () => o.run({ ...values })); ed.requestRender(); };
  const rows = o.fields.map((f) => {
    values[f.key] = f.value ?? (f.type === 'number' ? 0 : f.type === 'check' ? false : f.type === 'color' ? '#ffffff' : f.type === 'select' ? (Array.isArray(f.options?.[0]) ? f.options![0][0] : f.options?.[0]) : '');
    switch (f.type) {
      case 'number':
        return new NumberBox({ label: f.label, title: f.title ?? f.label, get: () => Number(values[f.key]), set: (v, fin) => { values[f.key] = v; if (fin || o.live) preview(); }, min: f.min, max: f.max, step: f.step ?? 1, suffix: f.suffix, prop: null }).el;
      case 'select': {
        const opts = (f.options ?? []).map((x) => (Array.isArray(x) ? { value: x[0], label: x[1] } : { value: x, label: x }));
        const dd = new Dropdown({ options: opts, value: String(values[f.key]), title: f.title ?? f.label, onChange: (v) => { values[f.key] = v; preview(); } });
        return h('div', { class: 'field wide' }, h('label', {}, f.label), dd.el);
      }
      case 'color': {
        const ci = new ColorInput({ host: colorHost(f.label, () => ({ color: String(values[f.key]), alpha: 1 }), (c) => { values[f.key] = c; preview(); }, { ed }), noOpacity: true });
        return h('div', { class: 'row' }, h('span', { class: 'ib-lab' }, f.label), ci.el);
      }
      case 'check': {
        const i = h('input', { type: 'checkbox' }); i.checked = !!values[f.key];
        i.onchange = () => { values[f.key] = i.checked; preview(); };
        return h('label', { class: 'check', title: f.title ?? '' }, i, h('span', {}, f.label));
      }
      default: {
        const i = h('input', { type: 'text', value: String(values[f.key] ?? ''), spellcheck: 'false' });
        i.oninput = () => { values[f.key] = i.value; preview(); };
        return h('div', { class: 'field wide' }, h('label', {}, f.label), i);
      }
    }
  });
  const body = h('div', { class: 'ib form' }, ...rows,
    h('div', { class: 'row' }, h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: async () => { s.revert(); await runSafe(o.title, () => o.run({ ...values })); kept = true; s.emit('change'); s.commit(o.title); ed.requestRender(); close(); } }, o.okLabel ?? 'OK')));
  const close = modal(o.title, body, { onClose: () => { if (!kept) { s.revert(); ed.requestRender(); } }, preview: o.live ? { pause: () => { s.revert(); ed.requestRender(); }, resume: preview } : undefined });
  preview();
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
        { key: 'count', label: 'Count', type: 'number', value: 5, min: 1, max: 50 },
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

/** A code editor window (monospace, Tab inserts spaces). */
function codeEditor(title: string, text: string, onSave: ((t: string) => void) | null) {
  const ta = h('textarea', { class: 'ux-code', spellcheck: 'false', wrap: 'off' }) as HTMLTextAreaElement;
  ta.value = text;
  ta.readOnly = !onSave;
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Tab' && onSave) { e.preventDefault(); const a = ta.selectionStart; ta.setRangeText('  ', a, ta.selectionEnd, 'end'); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && onSave) { e.preventDefault(); onSave(ta.value); close(); }
  });
  const body = h('div', { class: 'ux-ed' }, ta,
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => { void navigator.clipboard?.writeText(ta.value).then(() => toast('Copied')); } }, svgIcon(ICONS.copy, 12), 'Copy'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => close() }, onSave ? 'Cancel' : 'Close'),
      onSave ? h('button', { class: 'btn primary', title: 'Save and reload the extension (Ctrl+S)', onclick: () => { onSave(ta.value); close(); } }, 'Save') : null));
  const close = modal(title, body, { wide: true, resizable: true });
  setTimeout(() => ta.focus(), 0);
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
        btn('trash', 'Remove', () => { removeExtension(x.id); draw(); }));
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
      h('button', { class: 'btn', title: 'See the build instructions for AI assistants', onclick: () => codeEditor('Extension build instructions (for AI assistants)', EXTENSION_PROMPT, null) }, 'View AI prompt'),
      h('button', { class: 'btn primary', title: 'Copy the build instructions, then paste them into Gemini, ChatGPT, Claude… with what you want the extension to do', onclick: () => { void navigator.clipboard?.writeText(EXTENSION_PROMPT).then(() => toast('AI prompt copied — paste it into your assistant, then describe the extension you want')); } }, svgIcon(ICONS.copy, 12), 'Copy AI prompt')));
  modal('Manage Extensions', body, { wide: true });
}
