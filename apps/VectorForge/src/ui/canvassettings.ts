// The document's grid and checkerboards (Properties with nothing selected, and the Document Setup window), and the same
// settings as defaults for every document (Preferences › Canvas). The rows are shared: @forge/controls/gridsettings.
import { checkRow, gridSettings, type ColorBox } from '@forge/controls/gridsettings';
import { Dropdown } from '@forge/controls/dropdown';
import { fullGrid } from '@forge/drawing/grid';
import type { DocGrid } from '@forge/drawing/model/types';
import { docGrid, patchGrid } from '../core/docgrid';
import type { Editor } from '../core/editor';
import { ColorInput } from './components/colorinput';
import { colorHost } from './components/painthost';
import { saveSnap } from './controlbar';
import { h, toast } from './dom';
import { CHECK_SIZE, CHECKS_DARK, CHECKS_LIGHT, deskChecks, deskCheckSize, deskOf, pageChecks, pageCheckSize } from './page-backdrop';
import { PREFS, setPrefs } from './prefs';


const colors: ColorBox = (title, get, set, o) => new ColorInput({ host: colorHost(title, get, set), noOpacity: o?.noAlpha, cls: o?.noAlpha ? 'ci-pair' : '' }).el;

/** The grid of the open document. */
export function docGridSettings(ed: Editor): HTMLElement {
  const s = ed.store, st = ed.snapper.settings;
  const done = () => { s.emit('change'); ed.requestRender(); };
  return gridSettings({
    color: colors, get: () => docGrid(s.doc), base: fullGrid(PREFS.grid),
    set: (p, final) => { patchGrid(s.doc, p); done(); if (final) s.commit('Grid'); },
    snap: { on: () => st.enabled && st.grid, set: (v) => { st.grid = v; if (v) st.enabled = true; saveSnap(ed); done(); }, always: () => st.gridAlways, setAlways: (v) => { st.gridAlways = v; saveSnap(ed); } },
    keep: () => { const { show: _s, ...g } = docGrid(s.doc); setPrefs({ grid: g }); toast('New documents start with this grid'); },
    reset: () => { s.doc.grid = { ...fullGrid({ show: !!s.doc.grid?.show }, PREFS.grid) }; done(); s.commit('Reset grid'); },
  });
}

/** The checkerboards of the open document: on the page, and all around it. */
export function docChecks(ed: Editor, redraw: () => void): HTMLElement {
  const s = ed.store, d = () => s.doc;
  const done = (final: boolean, label: string) => { s.emit('change'); ed.requestRender(); if (final) s.commit(label); };
  const mode = new Dropdown({
    options: [{ value: 'app', label: 'As set in the status bar' }, { value: 'theme', label: 'Theme gray' }, { value: 'checker', label: 'Checkerboard' }, { value: 'color', label: 'Color' }],
    value: d().desk?.mode ?? 'app', editable: false, cls: 'gset-kind', title: 'What this document shows around its page',
    onChange: (v) => { if (v === 'app') delete d().desk; else d().desk = { mode: v as 'theme', color: deskOf(d()).color }; done(true, 'Canvas background'); redraw(); },
  });
  const desk = deskOf(d());
  return h('div', { class: 'gset' },
    checkRow('Page', 'The checks behind a transparent page, in this document', {
      color: colors, get: () => ({ a: pageChecks(d())[0], b: pageChecks(d())[1], size: pageCheckSize(d()) }),
      set: (c, f) => { d().checker = [c.a, c.b]; d().checkSize = c.size; done(f, 'Page checks'); if (f) redraw(); },
      isSet: () => !!d().checker || d().checkSize !== undefined, reset: () => { delete d().checker; delete d().checkSize; done(true, 'Page checks'); redraw(); },
    }),
    h('div', { class: 'gset-row', title: 'The canvas around the page, in this document' }, h('span', { class: 'gset-lab' }, 'Around it'), h('div', { class: 'gset-ctl' }, mode.el)),
    ...(desk.mode === 'checker' ? [checkRow('Canvas', 'The checks all around the page, in this document', {
      color: colors, get: () => ({ a: deskChecks(d())[0], b: deskChecks(d())[1], size: deskCheckSize(d()) }),
      set: (c, f) => { d().deskChecker = [c.a, c.b]; d().deskCheckSize = c.size; done(f, 'Canvas checks'); if (f) redraw(); },
      isSet: () => !!d().deskChecker || d().deskCheckSize !== undefined, reset: () => { delete d().deskChecker; delete d().deskCheckSize; done(true, 'Canvas checks'); redraw(); },
    })] : []),
    ...(d().desk?.mode === 'color' ? [h('div', { class: 'gset-row' }, h('span', { class: 'gset-lab' }, 'Color'), h('div', { class: 'gset-ctl' }, colors('Canvas color', () => ({ color: d().desk!.color, alpha: 1 }), (c, _a, f) => { d().desk = { mode: 'color', color: c }; done(f, 'Canvas color'); }, { noAlpha: true })))] : []));
}

/** Preferences › Canvas: the grid new documents start with. */
export function defaultGridSettings(onChange: () => void): HTMLElement {
  const put = (g: Partial<DocGrid> | undefined) => { setPrefs({ grid: g }); onChange(); };
  return gridSettings({ color: colors, defaults: true, get: () => fullGrid(PREFS.grid), set: (p) => put({ ...(PREFS.grid ?? {}), ...p }), reset: () => put(undefined), resetTitle: 'Back to VectorForge’s own grid' });
}

/** Preferences › Canvas: the checks every document uses unless it has its own. */
export function defaultChecks(onChange: () => void): HTMLElement {
  const put = (p: NonNullable<typeof PREFS.checker>) => { const c = { ...(PREFS.checker ?? {}), ...p }; for (const k of Object.keys(c) as (keyof typeof c)[]) if (c[k] === undefined) delete c[k]; setPrefs({ checker: Object.keys(c).length ? c : undefined }); onChange(); };
  const el = h('div', { class: 'gset' });
  const draw = () => el.replaceChildren(
    checkRow('Page', 'The checks behind a transparent page (and in Layers thumbnails). A document can have its own in its properties.', {
      color: colors, get: () => { const c = PREFS.checker?.page ?? CHECKS_LIGHT; return { a: c[0], b: c[1], size: PREFS.checker?.pageSize ?? CHECK_SIZE }; },
      set: (c, f) => { put({ page: [c.a, c.b], pageSize: c.size }); if (f) draw(); }, isSet: () => !!(PREFS.checker?.page || PREFS.checker?.pageSize), reset: () => { put({ page: undefined, pageSize: undefined }); draw(); },
    }),
    checkRow('Canvas', 'The checks around the page when the canvas is set to Checkerboard (status bar, or a document’s properties), also used on the page then', {
      color: colors, get: () => { const c = PREFS.checker?.desk ?? CHECKS_DARK; return { a: c[0], b: c[1], size: PREFS.checker?.deskSize ?? CHECK_SIZE }; },
      set: (c, f) => { put({ desk: [c.a, c.b], deskSize: c.size }); if (f) draw(); }, isSet: () => !!(PREFS.checker?.desk || PREFS.checker?.deskSize), reset: () => { put({ desk: undefined, deskSize: undefined }); draw(); },
    }));
  draw();
  return el;
}
