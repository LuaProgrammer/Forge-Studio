// SurfacePaint's extensions: the `sp` object they get, and how their commands reach the menus. Running them, their
// errors with lines, the log, the code editor, Manage Extensions and the AI prompt are the suite's (packages/controls/
// src/extensions.ts). The AI prompt's SurfacePaint part is docs/EXTENSIONS.md; examples are in docs/examples/.
//
// `sp` works with the layers of the texture set in front, by id, through plain copies. Every change happens inside
// `sp.edit(label, f)` (one undo step) or a dialog's `run` (previewed live from the layers as they were, one undo step
// on OK). What is undone is the layers' settings (not painted pixels) and the variants.
import { ExtHost, askConfirm, askText, extDialog, extensionsManager, writeWithAI, type ApiContext, type DialogSpec, type ExtTransaction } from '@forge/controls/extensions';
import { CH, S, walk, findLayer, type Ch, type Layer } from '../core/state';
import { markAll } from '../core/core';
import { applySnap, snap, type Snap } from '../layers/layers';
import { selectedLayers } from '../layers/multi';
import { select as selectLayer } from './commands';
import { VAR, saveVariant, showVariant, deleteVariant } from '../layers/variants';
import { toneOf } from '../layers/contentfx';
import { H, history, pushHistory, structEntry } from '../core/history';
import { bus } from '../util';
import { toast } from './toast';
import type { MenuItem } from './widgets';
import PROMPT from '../../../docs/EXTENSIONS.md?raw';
import VARIATIONS from '../../../docs/examples/material-variations.spext.js?raw';

export const SP_API_VERSION = 1;

const SAMPLE = `// @name Hide Other Layers
// A sample extension: hides every layer but the selected ones (one undo step).
sp.register({
  id: 'hide-others',
  name: 'Hide Other Layers',
  menu: 'Samples',
  needsSelection: true,
  run() {
    const keep = new Set(sp.selection());
    sp.edit('Hide other layers', () => {
      for (const L of sp.layers()) if (!keep.has(L.id) && L.type !== 'folder') sp.setVisible(L.id, false);
    });
  },
});
`;

/** Everything an edit can change: every layer's settings in the set in front, and the variants. */
interface State { layers: Map<number, Snap>; variants: string }
const stateNow = (): State => {
  const layers = new Map<number, Snap>();
  for (const { L } of walk()) layers.set(L.id, snap(L));
  return { layers, variants: JSON.stringify({ list: VAR.list, cur: VAR.cur }) };
};
function putState(st: State) {
  for (const { L } of walk()) { const s = st.layers.get(L.id); if (s) applySnap(L, s); }
  const v = JSON.parse(st.variants); VAR.list = v.list; VAR.cur = v.cur;
  for (const { L } of walk()) L.thumbDirty = true;
  markAll(); S.dirty = true; bus.emit('layers'); bus.emit('layer-props'); bus.emit('variants');
}
/** One undo step from `before` to the state now (none when nothing changed). */
function pushStep(label: string, before: State) {
  const after = stateNow();
  const changed = after.variants !== before.variants || [...after.layers].some(([id, s]) => before.layers.get(id)?.json !== s.json);
  if (!changed) return;
  pushHistory(structEntry(label, () => putState(after), () => putState(before)));
  S.dirty = true;
}

let host: ExtHost | null = null;
let editing = 0;
const inEdit = <T>(f: () => T) => { editing++; try { return f(); } finally { editing--; } };

function makeApi(ctx: ApiContext) {
  const need = (id: number) => { const r = findLayer(Number(id)); if (!r) throw new Error(`No layer with id ${id} in this texture set`); return r.L; };
  const needFill = (id: number) => { const L = need(id); if (L.type !== 'fill') throw new Error(`“${L.name}” is not a fill layer`); return L; };
  const mustEdit = (what: string) => { if (!editing) throw new Error(`sp.${what} changes the layers: call it inside sp.edit('Label', () => { … }) or a dialog’s run`); };
  const done = (L: Layer) => { L.thumbDirty = true; if (L.type === 'fill') L.fillDirty = true; markAll(); S.dirty = true; bus.emit('layers'); bus.emit('layer-props'); };
  const layerOut = (L: Layer, parent: number | null, depth: number) => ({
    id: L.id, name: L.name, type: L.type, visible: L.visible, parent, depth, selected: selectedLayers().includes(L),
    opacity: { ...L.cho } as Record<Ch, number>,
  });
  const sp = {
    version: SP_API_VERSION,
    register: (c: Parameters<ApiContext['register']>[0]) => ctx.register(c),
    // ── layers of the texture set in front (top of the stack first)
    layers: () => {
      const out: ReturnType<typeof layerOut>[] = [];
      const rec = (list: Layer[], parent: number | null, depth: number) => { for (const L of list) { out.push(layerOut(L, parent, depth)); if (L.type === 'folder') rec(L.children, L.id, depth + 1); } };
      rec(S.layers, null, 0); return out;
    },
    layer: (id: number) => { const r = findLayer(Number(id)); return r ? layerOut(r.L, r.parent?.id ?? null, 0) : null; },
    selection: () => selectedLayers().map((L) => L.id),
    select: (id: number) => { selectLayer(need(id)); },
    /** A layer's Color settings: `{ mode: 'original' | 'gray' | 'tint', tint, hue (−180…180), sat (0…2, 1 = as is), val (−1…1) }`. */
    tone: (id: number) => toneOf(need(id)),
    /** A fill layer's material: base color, roughness, metallic (when it isn't from a material) and its adjustments. */
    fill: (id: number) => {
      const L = needFill(id), ch = L.fill.ch;
      return { color: ch.color.v as string, roughness: Number(ch.rough.v), metallic: Number(ch.metal.v), fromMaterial: !!L.mat, material: L.mat?.name ?? null, adj: JSON.parse(JSON.stringify(L.fill.adj)) };
    },
    // ── changes (inside sp.edit or a dialog's run)
    edit: (label: string, f: () => void) => {
      if (editing) { f(); return; }
      const before = stateNow(); editing++;
      try { f(); } catch (e) { editing--; putState(before); throw e; }
      editing--; pushStep(String(label || 'Extension'), before);
    },
    setVisible: (id: number, on: boolean) => { mustEdit('setVisible'); const L = need(id); L.visible = !!on; done(L); },
    /** A channel's opacity (0…1): channel `'color'`, `'rough'`, `'metal'`, `'normal'`, `'height'`, `'emis'` or `'opacity'`. */
    setOpacity: (id: number, channel: Ch, value: number) => { mustEdit('setOpacity'); if (!CH.includes(channel)) throw new Error(`Unknown channel "${channel}" (${CH.join(', ')})`); const L = need(id); L.cho[channel] = Math.max(0, Math.min(1, Number(value))); done(L); },
    rename: (id: number, name: string) => { mustEdit('rename'); const L = need(id); L.name = String(name); done(L); },
    /** Change the Color settings (only what is given). */
    setTone: (id: number, patch: Partial<{ mode: 'original' | 'gray' | 'tint'; tint: string; hue: number; sat: number; val: number }>) => {
      mustEdit('setTone'); const L = need(id), t = { ...toneOf(L), ...patch };
      t.hue = Math.max(-180, Math.min(180, Number(t.hue))); t.sat = Math.max(0, Math.min(2, Number(t.sat))); t.val = Math.max(-1, Math.min(1, Number(t.val)));
      (L as unknown as { tone: unknown }).tone = t; done(L);
    },
    /** Change a fill layer: `color` ('#rrggbb'), `roughness`, `metallic` (0…1, for fills without a material), `adj` (adjustments: hue, sat, bright, roughAdd, roughMul, metalMul…). */
    setFill: (id: number, patch: { color?: string; roughness?: number; metallic?: number; adj?: Record<string, unknown> }) => {
      mustEdit('setFill'); const L = needFill(id), ch = L.fill.ch;
      if (patch.color !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(patch.color)) throw new Error('A fill color is "#rrggbb"'); ch.color.v = patch.color.toLowerCase(); }
      if (patch.roughness !== undefined) ch.rough.v = Math.max(0, Math.min(1, Number(patch.roughness)));
      if (patch.metallic !== undefined) ch.metal.v = Math.max(0, Math.min(1, Number(patch.metallic)));
      if (patch.adj) { for (const k of Object.keys(patch.adj)) if (!(k in L.fill.adj)) throw new Error(`Unknown fill adjustment "${k}" (${Object.keys(L.fill.adj).join(', ')})`); Object.assign(L.fill.adj, patch.adj); }
      done(L);
    },
    // ── variants (colorways: how every layer looks, saved under a name)
    variants: {
      list: () => VAR.list.map((v) => v.name),
      current: () => VAR.cur,
      /** Save how the layers look now as a variant (over one with that name). */
      save: (name: string) => { mustEdit('variants.save'); saveVariant(String(name)); },
      /** Make the layers look like a saved variant. */
      show: (name: string) => { mustEdit('variants.show'); if (!VAR.list.some((v) => v.name === name)) throw new Error(`No variant named "${name}"`); showVariantQuiet(name); },
      remove: (name: string) => { mustEdit('variants.remove'); deleteVariant(String(name)); },
    },
    // ── app
    toast: (msg: string) => toast(String(msg)),
    log: (...a: unknown[]) => ctx.console.log(...a),
    ui: {
      dialog: (o: DialogSpec) => extDialog({ ...o, run: (v) => inEdit(() => o.run(v)) }, TX, ctx.guard),
      confirm: (message: string, o: { title?: string; okLabel?: string; cancelLabel?: string; danger?: boolean } = {}) => askConfirm(message, o),
      prompt: (title: string, label = '', value = '') => askText(title, label, value),
      alert: (message: string, title = 'Extension') => askConfirm(message, { title, okLabel: 'OK', cancelLabel: '' }).then(() => undefined),
      toast: (msg: string) => toast(String(msg)),
    },
  };
  return sp;
}
/** showVariant without its own undo step (the extension's edit is the step). */
function showVariantQuiet(name: string) {
  const n = history.length;
  showVariant(name);
  if (history.length === n + 1 && H.index === history.length) { history.pop(); H.index = history.length; }
}

/** A dialog's preview: the layers as they were, then `run` again; OK = one undo step, Cancel puts them back. */
let base: State | null = null;
const TX: ExtTransaction = {
  begin: () => { base = stateNow(); },
  preview: (f) => { if (base) putState(base); inEdit(f); },
  commit: (label) => { if (base) pushStep(label, base); base = null; },
  cancel: () => { if (base) { putState(base); base = null; } },
};

/** The Extensions menu's items (SurfacePaint's menus are built each time they open). */
export function extensionItems(): MenuItem[] {
  const out: MenuItem[] = [
    { label: 'Manage Extensions…', run: () => host && extensionsManager(host) },
    { label: 'Write an Extension with AI…', run: () => host && writeWithAI(host) },
  ];
  if (!host) return out;
  const cmds = [...host.builtin, ...host.commands];
  const item = (id: string): MenuItem => { const c = cmds.find((x) => x.id === id)!; return { label: c.name, cmd: c.id, run: c.run, disabled: c.enabled ? !c.enabled() : false }; };
  const list = host.menu(true);
  if (list.length) out.push({ sep: true });
  for (const x of list) out.push(typeof x === 'string' ? item(x) : { label: x.label, sub: () => x.sub.map(item) });
  return out;
}

export function installExtensions(o: { addCommand: (id: string, label: string, run: () => void) => void; removeCommand: (id: string) => void }) {
  host = new ExtHost({
    app: 'SurfacePaint', global: 'sp', storageKey: 'sp.extensions', fileSuffix: '.spext.js', apiVersion: SP_API_VERSION,
    apiDoc: PROMPT, sample: SAMPLE,
    examples: [{ name: 'Material Variations (the built-in one, as an editable copy)', code: VARIATIONS }, { name: 'Hide Other Layers (the New… sample)', code: SAMPLE }],
    builtins: [{ code: VARIATIONS, ids: { 'material-variations': 'ext.materialVariations' } }],
    makeApi: (ctx) => makeApi(ctx),
    addCommand: (c) => o.addCommand(c.id, c.name, c.run),
    removeCommand: (id) => o.removeCommand(id),
    hasSelection: () => selectedLayers().length > 0,
    toast: (m, kind) => toast(m, kind === 'error' ? 'bad' : kind === 'ok' ? 'ok' : '', undefined, kind === 'error' ? 6000 : undefined),
  });
  host.install();
  return host;
}
/** The `sp` object, for tests and the console (`window.SP.ext`). */
export const extApi = () => makeApi({ extId: 'console', register: () => { throw new Error('Register commands from an extension (Manage Extensions)'); }, guard: async (_n, f) => f(), console });
export const extHost = () => host;
