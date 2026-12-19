// MotionForge's extensions: the `mf` object they get, and how their commands reach the menus. Running them, their errors
// with lines, the log, the code editor, Manage Extensions and the AI prompt are the suite's (packages/controls/src/
// extensions.ts). The AI prompt's MotionForge part is docs/EXTENSIONS.md; examples are in docs/examples/.
//
// `mf` works with layer ids and plain copies of values. Every change happens inside `mf.edit(label, f)` (one undo
// step) or a dialog's `run` (previewed live from the project as it was, one undo step on OK).
import { ExtHost, askConfirm, askText, extDialog, extensionsManager, writeWithAI, type ApiContext, type DialogSpec, type ExtTransaction } from '@forge/controls/extensions';
import { P, setProject } from '@forge/motion/core/model/project';
import { PD, layerPropNames } from '@forge/motion/core/model/schema';
import { getProp, sortKeys } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { EASES, cloneEase } from '@forge/motion/core/easing';
import { deep, uid } from '@forge/motion/core/util';
import { Hist } from '../core/history';
import { S, layerById, selLayers } from '../state/app-state';
import { lifeIn, lifeOut } from '../anim/timing';
import { setTime } from '../anim/playback';
import { UI } from '../ui/ui';
import { toast } from '../ui/components/toast';
import { CMDS, runCmd } from './commands';
import PROMPT from '../../docs/EXTENSIONS.md?raw';
import WIGGLE from '../../docs/examples/wiggle.mfext.js?raw';

export const MF_API_VERSION = 1;

const SAMPLE = `// @name Fade In and Out
// A sample extension: fades the selected layers in at their start and out at their end.
mf.register({
  id: 'fade-in-out',
  name: 'Fade In and Out…',
  menu: 'Samples',
  needsSelection: true,
  run() {
    const ids = mf.selection();
    mf.ui.dialog({
      title: 'Fade In and Out',
      live: true,
      fields: [{ key: 'length', label: 'Fade length', type: 'number', value: 0.5, min: 0.05, step: 0.05, suffix: 's' }],
      run(v) {
        for (const id of ids) {
          const L = mf.layer(id);
          mf.key(id, 'opacity', L.start, 0);
          mf.key(id, 'opacity', L.start + v.length, 100);
          mf.key(id, 'opacity', L.end - v.length, 100);
          mf.key(id, 'opacity', L.end, 0);
        }
      },
    });
  },
});
`;

let host: ExtHost | null = null;
let editing = 0;
const refresh = () => UI.refreshAll();
const snapshot = () => JSON.stringify(P);
const restore = (s: string) => { setProject(JSON.parse(s)); if (!layerById(S.sel)) S.sel = null; S.selKeys.clear(); };

function makeApi(ctx: ApiContext) {
  const need = (id: string) => { const L = layerById(id); if (!L) throw new Error(`No layer with id "${id}"`); return L; };
  const mustEdit = (what: string) => { if (!editing) throw new Error(`mf.${what} changes the project: call it inside mf.edit('Label', () => { … }) or a dialog’s run`); };
  const needProp = (L: any, name: string) => { if (!layerPropNames(L).includes(name)) throw new Error(`Layer "${L.name}" has no property "${name}" (it has: ${layerPropNames(L).join(', ')})`); return getProp(L, name); };
  const easeOf = (e: unknown) => { if (e === undefined) return cloneEase(EASES.smooth); if (typeof e === 'string') { if (!(e in EASES)) throw new Error(`Unknown ease "${e}" (${Object.keys(EASES).join(', ')})`); return cloneEase(EASES[e]); } if (Array.isArray(e) && e.length === 4) return [...e]; throw new Error('An ease is a name or [x1, y1, x2, y2]'); };
  const layerOut = (L: any) => ({ id: L.id, name: L.name, type: L.type, kind: L.kind ?? null, parent: L.parent ?? null, visible: L.visible !== false, locked: !!L.locked, start: lifeIn(L), end: lifeOut(L), selected: selLayers().some((x) => x.id === L.id) });
  const mf = {
    version: MF_API_VERSION,
    register: (c: Parameters<ApiContext['register']>[0]) => ctx.register(c),
    // ── the composition and time
    comp: () => ({ name: P.name, width: P.w, height: P.h, fps: P.fps, duration: P.duration }),
    time: () => S.t,
    seek: (t: number) => setTime(Number(t) || 0),
    // ── layers (top of the list first)
    layers: () => P.layers.map(layerOut),
    layer: (id: string) => { const L = layerById(id); return L ? layerOut(L) : null; },
    selection: () => selLayers().map((L) => L.id),
    select: (ids: string[]) => { const ok = ids.filter((id) => layerById(id)); S.sel = ok[0] ?? null; S.selSet = new Set(ok); refresh(); },
    /** The properties a layer has (`position`, `scale`, `rotation`, `opacity`, …). */
    props: (id: string) => layerPropNames(need(id)),
    /** What kind of value a property holds: `{ type: 'num' | 'vec2' | 'paint' | …, min, max, unit, default }`. */
    propInfo: (name: string) => { const d = (PD as Record<string, any>)[name]; return d ? { type: d.type, label: d.label, min: d.min, max: d.max, unit: d.unit, default: deep(d.def) } : null; },
    /** A property's value at time t (default the playhead), keyframes and links worked out. */
    get: (id: string, name: string, t = S.t) => { const L = need(id); needProp(L, name); return deep(evalProp(L, name, t)); },
    /** A property's keyframes: `[{ t, v, ease }]` (empty when it isn't animated). */
    keys: (id: string, name: string) => { const p = needProp(need(id), name); return (p.k ?? []).map((k: any) => ({ t: k.t, v: deep(k.v), ease: k.e === 'hold' ? 'hold' : deep(k.e) })); },
    eases: () => Object.keys(EASES),
    // ── changes (inside mf.edit or a dialog's run)
    edit: (label: string, f: () => void) => {
      if (editing) { f(); return; }
      const before = snapshot(); editing++;
      try { f(); } catch (e) { editing--; restore(before); refresh(); throw e; }
      editing--; Hist.commit(String(label || 'Extension')); refresh();
    },
    /** The property's value with no animation (its keyframes are removed). */
    set: (id: string, name: string, value: unknown) => { mustEdit('set'); const p = needProp(need(id), name); p.v = deep(value); delete p.k; },
    /** A keyframe at time t (replaces one already there); `ease`: a name from mf.eases() or [x1, y1, x2, y2]. */
    key: (id: string, name: string, t: number, value: unknown, ease?: string | number[]) => {
      mustEdit('key'); const p = needProp(need(id), name), tt = Math.max(0, Math.min(P.duration, Number(t)));
      if (!Number.isFinite(tt)) throw new Error('mf.key needs a time in seconds');
      if (!p.k) p.k = [];
      const near = p.k.find((k: any) => Math.abs(k.t - tt) < 0.5 / P.fps);
      if (near) { near.v = deep(value); if (ease !== undefined) near.e = easeOf(ease); }
      else { p.k.push({ id: uid('k'), t: tt, v: deep(value), e: easeOf(ease) }); sortKeys(p); }
      p.v = deep(p.k[0].v);
    },
    /** Remove keyframes between a and b (default all); the value stays as it was at the playhead. */
    clearKeys: (id: string, name: string, a = -Infinity, b = Infinity) => {
      mustEdit('clearKeys'); const L = need(id), p = needProp(L, name); if (!p.k) return;
      const cur = deep(evalProp(L, name, S.t));
      p.k = p.k.filter((k: any) => k.t < a - 1e-9 || k.t > b + 1e-9);
      if (!p.k.length) { delete p.k; p.v = cur; }
    },
    rename: (id: string, name: string) => { mustEdit('rename'); need(id).name = String(name); },
    show: (id: string, visible = true) => { mustEdit('show'); need(id).visible = !!visible; },
    // ── app
    toast: (msg: string) => toast(String(msg)),
    log: (...a: unknown[]) => ctx.console.log(...a),
    run: (commandId: string) => runCmd(commandId),
    commands: () => Object.entries(CMDS as Record<string, { label?: string; run?: unknown }>).filter(([, c]) => c.run).map(([id, c]) => ({ id, label: c.label ?? id })),
    ui: {
      dialog: (o: DialogSpec) => extDialog({ ...o, run: (v) => inEdit(() => o.run(v)) }, TX, ctx.guard),
      confirm: (message: string, o: { title?: string; okLabel?: string; cancelLabel?: string; danger?: boolean } = {}) => askConfirm(message, o),
      prompt: (title: string, label = '', value = '') => askText(title, label, value),
      alert: (message: string, title = 'Extension') => askConfirm(message, { title, okLabel: 'OK', cancelLabel: '' }).then(() => undefined),
      toast: (msg: string) => toast(String(msg)),
    },
  };
  return mf;
}
const inEdit = <T>(f: () => T) => { editing++; try { return f(); } finally { editing--; } };

/** A dialog's preview: the project as it was, then `run` again; OK = one undo step, Cancel puts it back. */
let base: string | null = null;
const TX: ExtTransaction = {
  begin: () => { base = snapshot(); },
  preview: (f) => { if (base) restore(base); inEdit(f); refresh(); },
  commit: (label) => { base = null; Hist.commit(label); refresh(); },
  cancel: () => { if (base) { restore(base); base = null; refresh(); } },
};

/** The Extensions menu: Manage, Write with AI, then the extensions' commands (rebuilt each time it opens). */
export const extMenu: (string | null | { label: string; sub: string[] })[] = ['ext.manage', 'ext.writeAI'];
// (CMDS is read when installing: this module is imported while commands.ts is still loading)
const cmds = () => CMDS as unknown as Record<string, { label: string; run: () => void; enabled?: () => boolean; icon?: string }>;

export function installExtensions() {
  cmds()['ext.manage'] = { label: 'Manage Extensions…', run: () => extensionsManager(host!) };
  cmds()['ext.writeAI'] = { label: 'Write an Extension with AI…', run: () => writeWithAI(host!) };
  host = new ExtHost({
    app: 'MotionForge', global: 'mf', storageKey: 'mf.extensions', fileSuffix: '.mfext.js', apiVersion: MF_API_VERSION,
    apiDoc: PROMPT, sample: SAMPLE,
    examples: [{ name: 'Wiggle / Shake (the built-in one, as an editable copy)', code: WIGGLE }, { name: 'Fade In and Out (the New… sample)', code: SAMPLE }],
    builtins: [{ code: WIGGLE, ids: { wiggle: 'ext.wiggle' } }],
    makeApi: (ctx) => makeApi(ctx),
    addCommand: (c) => { cmds()[c.id] = { label: c.name, run: c.run, enabled: c.enabled }; },
    removeCommand: (id) => { delete cmds()[id]; },
    hasSelection: () => selLayers().length > 0,
    toast: (m, kind) => toast(m, kind === 'error' ? 6000 : undefined, kind === 'error' ? 'error' : 'info'),
  });
  const fill = () => { const list = host!.menu(true); extMenu.splice(0, extMenu.length, 'ext.manage', 'ext.writeAI', ...(list.length ? [null] : []), ...list); };
  host.on(fill);
  host.install(); fill();
  return host;
}
/** The `mf` object, for tests and the console (`window.motionforge.ext`). */
export const extApi = () => makeApi({ extId: 'console', register: () => { throw new Error('Register commands from an extension (Manage Extensions)'); }, guard: async (_n, f) => f(), console });
export const extHost = () => host;
