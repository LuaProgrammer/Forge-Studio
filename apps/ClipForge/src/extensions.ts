// ClipForge's extensions: the `cf` object they get, and how their commands reach the menus. Running them, their errors
// with lines, the log, the code editor, Manage Extensions and the AI prompt are the suite's (packages/controls/src/
// extensions.ts). The AI prompt's ClipForge part is docs/EXTENSIONS.md; examples are in docs/examples/.
//
// `cf` works with plain copies of clips (times in seconds on the sequence). Every change goes through `cut`, inside
// `cf.edit(label, f)` (one undo step) or a dialog's `run` (previewed live, one undo step on OK).
import { ExtHost, askConfirm, askText, extDialog, extensionsManager, writeWithAI, type ApiContext, type DialogSpec, type ExtTransaction } from '@forge/controls/extensions';
import type { BarItem } from '@forge/controls/menu';
import { cut, dur, endOf, newId, TRACKS, type Clip } from './edit';
import { newCaption } from './captions';
import { DEFS, setAt } from './clipprops';
import { analyze, PEAKS_PER_SEC, peakSpan } from './soundinfo';
import { program } from './transport';
import { seq } from './sequence';
import type { Media } from './media';
import { keys } from './keys';
import PROMPT from '../docs/EXTENSIONS.md?raw';
import SILENCES from '../docs/examples/cut-silences.cfext.js?raw';

export const CF_API_VERSION = 1;
const EPS = 1e-6;

const SAMPLE = `// @name Marker Every N Seconds
// A sample extension: puts a marker every few seconds from the playhead to the end of the sequence.
cf.register({
  id: 'markers-every',
  name: 'Marker Every N Seconds…',
  menu: 'Samples',
  run() {
    cf.ui.dialog({
      title: 'Marker Every N Seconds',
      live: true,
      fields: [{ key: 'every', label: 'Every', type: 'number', value: 5, min: 0.5, step: 0.5, suffix: 's' }],
      run(v) {
        for (let t = cf.time(); t < cf.sequence().duration; t += v.every) cf.addMarker(t);
      },
    });
  },
});
`;

interface Deps { tell: (m: string) => void; findMedia: (id: string) => Media | undefined; media: () => Media[] }

/** A plain copy of a clip for extensions. */
function clipOut(c: Clip, m?: Media) {
  return {
    id: c.id, kind: c.kind, track: c.track, start: c.start, end: endOf(c), duration: dur(c), in: c.in, out: c.out, speed: c.speed ?? 1,
    media: c.media || null, name: m?.name ?? (c.kind === 'caption' || c.kind === 'title' ? c.text ?? '' : ''), text: c.text, link: c.link ?? null,
    selected: cut.sel.has(c.id),
  };
}

let host: ExtHost | null = null;
/** Changes are allowed only inside `cf.edit` or a dialog's run (so each is one undo step). */
let editing = 0;

function makeApi(d: Deps, ctx: ApiContext) {
  const need = (id: string) => { const c = cut.byId(id); if (!c) throw new Error(`No clip with id "${id}"`); return c; };
  const mustEdit = (what: string) => { if (!editing) throw new Error(`cf.${what} changes the sequence: call it inside cf.edit('Label', () => { … }) or a dialog’s run`); };
  const tracksOf = (t?: string | string[]) => (t === undefined ? null : Array.isArray(t) ? t : [t]);
  const cf = {
    version: CF_API_VERSION,
    register: (c: Parameters<ApiContext['register']>[0]) => ctx.register(c),
    // ── the sequence
    sequence: () => { const s = seq.cur; return s ? { name: s.name, width: s.w, height: s.h, fps: s.fps, duration: cut.end() } : null; },
    tracks: () => TRACKS.map((t) => ({ id: t.id, kind: t.kind, name: t.name, hidden: cut.off.has(t.id) })),
    clips: (track?: string) => cut.clips.filter((c) => !track || c.track === track).sort((a, b) => a.start - b.start || a.track.localeCompare(b.track)).map((c) => clipOut(c, d.findMedia(c.media))),
    clip: (id: string) => { const c = cut.byId(id); return c ? clipOut(c, d.findMedia(c.media)) : null; },
    /** Selected clip ids (in sequence order). */
    selection: () => cut.clips.filter((c) => cut.sel.has(c.id)).sort((a, b) => a.start - b.start).map((c) => c.id),
    select: (ids: string[]) => { cut.sel.clear(); for (const id of ids) if (cut.byId(id)) cut.sel.add(id); cut.gap = null; cut.tell(); },
    /** Clip ids linked to these (a video and its sound), themselves included. */
    linked: (ids: string | string[]) => [...cut.linked(Array.isArray(ids) ? ids : [ids])],
    /** Clips that overlap the time a…b (on some tracks). */
    clipsIn: (a: number, b: number, tracks?: string | string[]) => { const tr = tracksOf(tracks); return cut.clips.filter((c) => (!tr || tr.includes(c.track)) && c.start < b - EPS && endOf(c) > a + EPS).map((c) => c.id); },
    markers: () => [...cut.markers].sort((a, b) => a - b),
    media: () => d.media().map((m) => ({ id: m.id, name: m.name, kind: m.kind, duration: m.duration ?? 0, width: m.w ?? 0, height: m.h ?? 0, fps: m.fps ?? 0, sound: !!m.acodec || m.kind === 'audio', offline: !!m.offline })),
    // ── the playhead
    time: () => program.t,
    seek: (t: number) => { program.seek(Math.max(0, Number(t) || 0)); },
    // ── changes (inside cf.edit or a dialog's run)
    /** One undo step: every change `f` makes. */
    edit: (label: string, f: () => void) => {
      if (editing) { f(); return; }
      // Like a drag: on an error everything it did is taken back.
      cut.begin(); editing++;
      try { f(); } catch (e) { editing--; cut.cancel(); throw e; }
      editing--; cut.finish(String(label || 'Extension'));
    },
    /** Cut clips at time t (on some tracks; default all). Returns how many were cut. */
    razor: (t: number, tracks?: string | string[]) => { mustEdit('razor'); return cut.razor(t, tracksOf(tracks)); },
    /** Remove clips (and what is linked to them); `ripple: true` closes the gap as far as the other tracks allow. */
    remove: (ids: string | string[], o: { ripple?: boolean } = {}) => { mustEdit('remove'); const l = Array.isArray(ids) ? ids : [ids]; if (o.ripple) return cut.rippleDelete(l); cut.lift(l); return true; },
    /** Remove the time a…b on some tracks (default all): cut at both ends, take out what is between; `ripple` closes up. */
    removeRange: (a: number, b: number, o: { tracks?: string | string[]; ripple?: boolean } = {}) => {
      mustEdit('removeRange');
      if (!(b > a + EPS)) return true;
      const tr = tracksOf(o.tracks);
      cut.razor(b, tr); cut.razor(a, tr);
      const gone = cut.clips.filter((c) => (!tr || tr.includes(c.track)) && c.start >= a - EPS && endOf(c) <= b + EPS).map((c) => c.id);
      if (!gone.length) return true;
      if (!o.ripple) { cut.remove(gone); return true; }
      cut.remove(gone);
      const d = Math.min(b - a, cut.room(b)); cut.shift(b, -d);
      return d >= b - a - EPS;
    },
    /** Move clips (and what is linked) by dt seconds. */
    move: (ids: string | string[], dt: number) => { mustEdit('move'); cut.move(cut.linked(Array.isArray(ids) ? ids : [ids]), dt); },
    /** A clip's property (`opacity`, `volume`, `posX`, `posY`, `zoom`, `rot`, `pan`, crops…) at a time on the sequence. */
    get: (id: string, prop: string, t = program.t) => { const c = need(id), def = DEFS[prop]; if (!def) throw new Error(`Unknown property "${prop}" (${Object.keys(DEFS).join(', ')})`); const p = c.p?.[prop]; return p ? (p.k?.length ? valueAt(p, t - c.start, def.def) : p.v) : def.def; },
    /** Set a property: without `t` its value everywhere (keyframes removed); with `t` a keyframe there. */
    set: (id: string, prop: string, value: number, t?: number) => {
      mustEdit('set'); const c = need(id), def = DEFS[prop];
      if (!def) throw new Error(`Unknown property "${prop}" (${Object.keys(DEFS).join(', ')})`);
      const v = Math.max(def.min ?? -Infinity, Math.min(def.max ?? Infinity, Number(value)));
      c.p = c.p ?? {};
      if (t === undefined) c.p[prop] = { v }; else setAt(c.p, prop, def.def, t - c.start, v);
    },
    speed: (id: string, speed: number) => { mustEdit('speed'); cut.setSpeed([id], Math.max(0.05, Math.min(20, Number(speed))), true); },
    fades: (id: string, fadeIn?: number, fadeOut?: number) => { mustEdit('fades'); const c = need(id); if (fadeIn !== undefined) c.fadeIn = Math.max(0, fadeIn) || undefined; if (fadeOut !== undefined) c.fadeOut = Math.max(0, fadeOut) || undefined; },
    addMarker: (t: number) => { mustEdit('addMarker'); if (!cut.markers.some((m) => Math.abs(m - t) < 1e-3)) cut.markers.push(Math.max(0, t)); },
    removeMarker: (t: number) => { mustEdit('removeMarker'); cut.markers = cut.markers.filter((m) => Math.abs(m - t) > 1e-3); },
    /** A caption on a captions track; returns its id. */
    addCaption: (text: string, start: number, end: number, track?: string) => {
      mustEdit('addCaption');
      const tr = track ?? TRACKS.find((t) => t.kind === 'caption')?.id ?? 'T1', c = newCaption(Math.max(0, start), Math.max(0.1, end - start), String(text), tr);
      cut.place([c]); return c.id;
    },
    // ── sound
    sound: {
      /**
       * How loud a clip is over its time on the sequence, one value per `step` seconds: the loudest moment of each step
       * in dB (0 = full scale, −100 = silent), with its Volume left out. Waits for the file to be listened to.
       */
      levels: async (id: string, step = 0.05) => {
        const c = need(id), m = d.findMedia(c.media);
        if (!m) throw new Error('That clip has no media (captions and titles have no sound)');
        const info = await analyze(m);
        if (!info) throw new Error(`${m.name} has no sound that can be read`);
        step = Math.max(1 / PEAKS_PER_SEC, Number(step) || 0.05);
        const out: number[] = [], sp = c.speed ?? 1;
        for (let t = c.start; t < endOf(c) - EPS; t += step) {
          const a = (c.in + (t - c.start) * sp) * PEAKS_PER_SEC, b = (c.in + (Math.min(endOf(c), t + step) - c.start) * sp) * PEAKS_PER_SEC;
          const pk = Math.max(...info.peaks.map((p) => peakSpan(p, a, b)));
          out.push(pk > 1e-5 ? Math.max(-100, 20 * Math.log10(pk)) : -100);
        }
        return out;
      },
    },
    // ── messages and windows
    toast: (msg: string) => d.tell(String(msg)),
    log: (...a: unknown[]) => ctx.console.log(...a),
    run: (commandId: string) => keys.run(commandId),
    commands: () => [...keys.actions.values()].map((c) => ({ id: c.id, label: c.label })),
    ui: {
      dialog: (o: DialogSpec) => extDialog({ ...o, run: (v) => okRun(() => o.run(v)) }, TX, ctx.guard),
      confirm: (message: string, o: { title?: string; okLabel?: string; cancelLabel?: string; danger?: boolean } = {}) => askConfirm(message, o),
      prompt: (title: string, label = '', value = '') => askText(title, label, value),
      alert: (message: string, title = 'Extension') => askConfirm(message, { title, okLabel: 'OK', cancelLabel: '' }).then(() => undefined),
      toast: (msg: string) => d.tell(String(msg)),
    },
  };
  return cf;
}
function valueAt(p: { v: number; k?: { t: number; v: number }[] }, rel: number, def: number) {
  const k = p.k ?? []; if (!k.length) return p.v ?? def;
  if (rel <= k[0].t) return k[0].v; if (rel >= k[k.length - 1].t) return k[k.length - 1].v;
  const i = k.findIndex((x) => x.t > rel), a = k[i - 1], b = k[i];
  return a.v + (b.v - a.v) * ((rel - a.t) / (b.t - a.t));
}

/** A dialog's preview: the sequence as it was, then `run` again (cut's drag transaction); OK = one undo step. */
const TX: ExtTransaction = {
  begin: () => cut.begin(),
  preview: (f) => cut.live(() => { editing++; try { f(); } finally { editing--; } }),
  commit: (label) => { editing++; try { cut.finish(label); } finally { editing--; } },
  cancel: () => cut.cancel(),
};
// OK runs `run` once more outside `preview`: it must be allowed to change things too.
const okRun = <T>(f: () => T) => { editing++; try { return f(); } finally { editing--; } };

/** The Extensions menu: Manage, Write with AI, then the extensions' commands (it is rebuilt each time it opens). */
export const extMenu: BarItem[] = ['ext.manage', 'ext.writeAI'];

export function installExtensions(d: Deps) {
  host = new ExtHost({
    app: 'ClipForge', global: 'cf', storageKey: 'cf.extensions', fileSuffix: '.cfext.js', apiVersion: CF_API_VERSION,
    apiDoc: PROMPT, sample: SAMPLE,
    examples: [{ name: 'Cut the Silences (the built-in one, as an editable copy)', code: SILENCES }, { name: 'Marker Every N Seconds (the New… sample)', code: SAMPLE }],
    builtins: [{ code: SILENCES, ids: { 'cut-silences': 'ext.cutSilences' } }],
    makeApi: (ctx) => makeApi(d, ctx),
    addCommand: (c) => keys.add([{ id: c.id, label: c.name, cat: 'Extensions', run: c.run, enabled: c.enabled, why: c.enabled ? () => 'Select clips first' : undefined }]),
    removeCommand: (id) => { keys.actions.delete(id); keys.reindex(); },
    hasSelection: () => cut.sel.size > 0,
    toast: (m) => d.tell(m),
  });
  keys.add([
    { id: 'ext.manage', label: 'Manage Extensions…', cat: 'Extensions', run: () => extensionsManager(host!) },
    { id: 'ext.writeAI', label: 'Write an Extension with AI…', cat: 'Extensions', run: () => writeWithAI(host!) },
  ]);
  const fill = () => { const cmds = host!.menu(true); extMenu.splice(0, extMenu.length, 'ext.manage', 'ext.writeAI', ...(cmds.length ? [null] : []), ...cmds); };
  host.on(fill);
  host.install(); fill();
  return host;
}
/** The `cf` object, for tests and the console (`window.clipforge.ext`). */
export const extApi = (d: Deps) => makeApi(d, { extId: 'console', register: () => { throw new Error('Register commands from an extension (Manage Extensions)'); }, guard: async (_n, f) => f(), console });
export { newId };
