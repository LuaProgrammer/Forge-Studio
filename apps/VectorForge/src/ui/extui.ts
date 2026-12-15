// The extension UI kit: every input component of the app, laid out from a plain list of fields, for `vf.ui.dialog`,
// `vf.ui.panel` and friends (see docs/EXTENSIONS.md). Extensions never touch the DOM: they describe fields, and this
// builds them from the same modular components the app's own panels use (NumberBox, Slider, PairBox, Dropdown,
// ColorInput and the color selector, the font picker, CodeEditor…), so they look and behave like the rest of the app —
// drag to scrub, wheel and arrow keys, math in number boxes, live previews.
import type { Editor } from '../core/editor';
import type { Paint } from '@forge/drawing/model/types';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { NumberBox } from '@forge/controls/numbox';
import { Slider } from '@forge/controls/slider';
import { PairBox } from './components/pairbox';
import { Dropdown } from '@forge/controls/dropdown';
import { ColorInput } from './components/colorinput';
import { colorHost, type PaintHost } from './components/painthost';
import { DropButton } from './components/dropbutton';
import { CodeEditor, type CodeLang } from './components/codeeditor';
import { fontField } from './fontpicker';
import { glideDrag } from '@forge/controls/mathfield';
import { channelRange, channelTrack, hexToHsv, hsvToHex, shiftHsv, type ColorChannel } from './colormath';

export type ExtFieldType =
  | 'number' | 'slider' | 'angle' | 'pair' | 'point' | 'size'
  | 'text' | 'textarea' | 'code'
  | 'select' | 'segmented' | 'radio' | 'list'
  | 'color' | 'paint' | 'gradient' | 'colorslider' | 'hsv' | 'swatches'
  | 'check' | 'toggle' | 'font' | 'icon'
  | 'button' | 'preview' | 'progress'
  | 'row' | 'group' | 'tabs' | 'heading' | 'note' | 'separator';

type Values = Record<string, unknown>;
type Option = [string, string] | string | { value: string; label?: string; icon?: string; title?: string };

/** One field of a form (the dialog's or a panel's). Only `type` is always needed; inputs need `key`. */
export interface ExtField {
  type: ExtFieldType;
  key?: string;
  label?: string;
  value?: unknown;
  title?: string;
  /** Numbers: ends, step, unit. */
  min?: number; max?: number; step?: number; suffix?: string; decimals?: number;
  /** Numbers: whole numbers only (a typed fraction rounds). On by itself when `decimals` is 0. */
  integer?: boolean;
  /** select / segmented / radio / list choices: `[value, label]`, a plain string, or `{ value, label, icon }`. */
  options?: Option[];
  /** pair / point / size: the two labels (default X / Y or W / H) and whether they start linked. */
  labels?: [string, string]; linked?: boolean;
  /** color: keep the opacity too (the value is then `{ color, alpha }`). */
  alpha?: boolean;
  /**
   * colorslider: which channel ('hue', 'saturation', 'value', 'lightness', 'red', 'green', 'blue', 'alpha'), the color
   * its track is drawn from (`base`: a hex or `(values) => hex`), and `relative` (a shift: hue −180…180°, the others
   * −100…100 %, as in vf.colors.shift) or absolute. hsv: three such sliders (H, S, V); its value is `{ h, s, v }`.
   */
  channel?: ColorChannel; base?: string | ((values: Values) => string); relative?: boolean;
  /** swatches: the chips (`(values) => hex[]` is asked again after every change); `pick` makes a click choose one. */
  colors?: string[] | ((values: Values) => string[]); pick?: boolean; chip?: number;
  /** text / textarea / code. */
  placeholder?: string; rows?: number; language?: CodeLang;
  /** An icon (from vf.ui.icons()) beside the label, or on a button. */
  icon?: string;
  /** row / group / tabs: what's inside. */
  fields?: ExtField[];
  tabs?: { label: string; icon?: string; fields: ExtField[] }[];
  /** group: starts folded. */
  collapsed?: boolean;
  /** heading / note: the text (a function: asked again after every change, for live readouts). */
  text?: string | ((values: Values) => string);
  /** button: run on click; style 'primary' for the main one. */
  onClick?: (values: Values, ui: FormController) => void | Promise<void>;
  style?: 'primary' | 'default' | 'danger';
  /** preview: draw on a canvas (CSS px, already scaled for the screen) every time a value changes. */
  draw?: (ctx: CanvasRenderingContext2D, values: Values, width: number, height: number) => void;
  height?: number;
  /** Width in px (inputs in a row share the space otherwise). */
  width?: number;
  /** Show / enable it only when this says so (asked again after every change). */
  visible?: (values: Values) => boolean;
  enabled?: (values: Values) => boolean;
  /** Called when this field changes (after the values are updated). */
  onChange?: (value: unknown, values: Values, ui: FormController) => void;
}

/** What an extension gets back from a form: read and write the values, refresh, close. */
export interface FormController {
  readonly values: Values;
  get(key: string): unknown;
  /** Set a value (and update its input). */
  set(key: string, value: unknown): void;
  /** Change a select / segmented / radio / list field's choices. */
  setOptions(key: string, options: Option[]): void;
  /** Re-check visible / enabled and redraw previews. */
  refresh(): void;
  close(): void;
}

const safeText = (fn: (v: Values) => string, v: Values) => { try { return String(fn(v)); } catch { return ''; } };
const iconOf = (n?: string) => (n && n in ICONS ? svgIcon(ICONS[n as IconName], 13) : null);
const optList = (o: Option[] = []) => o.map((x) => (Array.isArray(x) ? { value: x[0], label: x[1] } : typeof x === 'string' ? { value: x, label: x } : { value: x.value, label: x.label ?? x.value, icon: x.icon, title: x.title }));

/** The starting value of a field. */
export function defaultValue(f: ExtField): unknown {
  if (f.value !== undefined) return JSON.parse(JSON.stringify(f.value));
  switch (f.type) {
    case 'number': case 'slider': case 'angle': return f.min !== undefined && f.min > 0 ? f.min : 0;
    case 'pair': return [0, 0];
    case 'point': return { x: 0, y: 0 };
    case 'size': return { w: 100, h: 100 };
    case 'check': case 'toggle': return false;
    case 'color': return f.alpha ? { color: '#ffffff', alpha: 1 } : '#ffffff';
    case 'colorslider': return f.relative ? 0 : f.channel === 'hue' ? 0 : 100;
    case 'hsv': return { h: 0, s: 0, v: 0 };
    case 'swatches': return f.pick ? '' : null;
    case 'paint': case 'gradient': return f.type === 'gradient'
      ? { type: 'linear', x1: 0, y1: 0, x2: 100, y2: 0, stops: [{ offset: 0, color: '#ffffff', alpha: 1 }, { offset: 1, color: '#000000', alpha: 1 }] }
      : { type: 'solid', color: '#ffffff', alpha: 1 };
    case 'select': case 'segmented': case 'radio': return optList(f.options)[0]?.value ?? '';
    case 'list': return [];
    case 'font': return 'Inter';
    case 'icon': return 'star';
    case 'progress': return 0;
    default: return '';
  }
}

interface Built { el: HTMLElement; sync?: () => void; f: ExtField }

/**
 * Lay out `fields`, reading and writing `values`. `changed(key, final)` runs after every change (final: the change is
 * done, e.g. the end of a drag) — dialogs preview there, panels commit.
 */
export function buildForm(ed: Editor, fields: ExtField[], values: Values, changed: (key: string, final: boolean) => void, close: () => void): { el: HTMLElement; ui: FormController } {
  const built: Built[] = [];
  const opts = new Map<string, Option[]>();
  const rebuilders = new Map<string, () => void>();
  let queued = false, pendingKey: string | null = null;
  const ui: FormController = {
    values,
    get: (k) => values[k],
    // Setting a value counts as a change (a live dialog previews it, a panel hears it), once per batch of sets and only
    // when something really changed, so an onChange that sets values can't loop.
    set: (k, v) => {
      if (JSON.stringify(values[k]) === JSON.stringify(v)) return;
      values[k] = v; refresh();
      pendingKey = k;
      if (!queued) { queued = true; queueMicrotask(() => { queued = false; if (pendingKey !== null) { const key = pendingKey; pendingKey = null; changed(key, true); refresh(); } }); }
    },
    setOptions: (k, o) => { opts.set(k, o); rebuilders.get(k)?.(); refresh(); },
    refresh: () => refresh(),
    close,
  };
  const put = (f: ExtField, v: unknown, final = true) => {
    if (!f.key) return;
    values[f.key] = v;
    try { f.onChange?.(v, values, ui); } catch (e) { console.error(e); }
    changed(f.key, final);
    refresh();
  };
  const refresh = () => {
    for (const b of built) {
      try { b.el.hidden = b.f.visible ? !b.f.visible(values) : false; } catch { /* a broken test keeps it shown */ }
      try { const off = b.f.enabled ? !b.f.enabled(values) : false; b.el.classList.toggle('xf-off', off); b.el.toggleAttribute('inert', off); } catch { /* ignore */ }
      b.sync?.();
    }
  };
  const labeled = (f: ExtField, input: HTMLElement, wide = true) =>
    h('div', { class: `xf-field${wide ? ' wide' : ''}`, title: f.title ?? '' }, f.label ? h('label', { class: 'xf-label' }, iconOf(f.icon), f.label) : null, input);

  const one = (f: ExtField): HTMLElement => {
    const k = f.key ?? '';
    if (f.key && !(f.key in values)) values[f.key] = defaultValue(f);
    const num = () => Number(values[k]) || 0;
    let el: HTMLElement, sync: (() => void) | undefined;
    switch (f.type) {
      case 'number': {
        const nb = new NumberBox({ label: f.label, icon: f.icon as IconName | undefined, title: f.title ?? f.label, get: num, set: (v, fin) => put(f, v, fin), min: f.min, max: f.max, step: f.step ?? 1, suffix: f.suffix, decimals: f.decimals, integer: f.integer, prop: null, width: f.width });
        el = nb.el; sync = () => nb.sync(); break;
      }
      case 'slider': {
        const sl = new Slider({ label: f.label ?? '', title: f.title, get: num, set: (v, fin) => put(f, v, fin), min: f.min ?? 0, max: f.max ?? 100, step: f.step ?? 1, suffix: f.suffix, decimals: f.decimals, integer: f.integer, def: f.value as number | undefined, prop: null });
        el = sl.el; sync = () => sl.sync(); break;
      }
      case 'angle': {
        // A dial and a number box: drag around the dial (Ctrl: 15° steps), or scrub / type the number.
        const dial = h('div', { class: 'xf-dial', title: 'Drag around to turn (Ctrl: 15° steps)' }, h('i', { class: 'xf-dial-hand' }));
        const hand = dial.firstElementChild as HTMLElement;
        const nb = new NumberBox({ title: f.title ?? f.label, get: num, set: (v, fin) => put(f, v, fin), min: f.min, max: f.max, step: f.step ?? 1, suffix: '°', decimals: f.decimals ?? 1, prop: null, width: 72 });
        dial.addEventListener('pointerdown', (e) => {
          const r = dial.getBoundingClientRect(), c = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          const at = (x: number, y: number, snap: boolean) => { let a = (Math.atan2(y - c.y, x - c.x) * 180) / Math.PI; if (snap) a = Math.round(a / 15) * 15; return Math.round(((a % 360) + 360) % 360 * 10) / 10; };
          let px = e.clientX, py = e.clientY;
          put(f, at(px, py, e.ctrlKey), false);
          glideDrag(dial, e, (dx, ev) => { px = ev.clientX; py = ev.clientY; void dx; put(f, at(px, py, ev.ctrlKey), false); }, () => put(f, num(), true));
        });
        sync = () => { nb.sync(); hand.style.transform = `rotate(${num()}deg)`; };
        el = labeled(f, h('div', { class: 'xf-angle' }, dial, nb.el)); break;
      }
      case 'pair': case 'point': case 'size': {
        const [ka, kb] = f.type === 'size' ? ['w', 'h'] : ['x', 'y'];
        const labs = f.labels ?? (f.type === 'size' ? ['W', 'H'] : ['X', 'Y']);
        const read = (): [number, number] => { const v = values[k] as unknown; return Array.isArray(v) ? [Number(v[0]) || 0, Number(v[1]) || 0] : v && typeof v === 'object' ? [Number((v as Record<string, number>)[ka]) || 0, Number((v as Record<string, number>)[kb]) || 0] : [0, 0]; };
        const write = (a: number, b: number) => (f.type === 'pair' ? [a, b] : { [ka]: a, [kb]: b });
        let link = !!f.linked;
        const pb = new PairBox({ labels: labs, get: [() => read()[0], () => read()[1]], set: (a, b, fin) => put(f, write(a, b), fin), linked: () => link, setLinked: (v) => { link = v; }, min: f.min, max: f.max, step: f.step, suffix: f.suffix, decimals: f.decimals, integer: f.integer, title: f.title ?? f.label });
        el = labeled(f, pb.el); sync = () => pb.sync(); break;
      }
      case 'text': {
        const i = h('input', { type: 'text', value: String(values[k] ?? ''), placeholder: f.placeholder ?? '', spellcheck: 'false' }) as HTMLInputElement;
        i.oninput = () => put(f, i.value, false); i.onchange = () => put(f, i.value, true);
        i.addEventListener('keydown', (e) => e.stopPropagation());
        el = labeled(f, i); sync = () => { if (document.activeElement !== i) i.value = String(values[k] ?? ''); }; break;
      }
      case 'textarea': {
        const t = h('textarea', { class: 'xf-textarea', rows: String(f.rows ?? 4), placeholder: f.placeholder ?? '', spellcheck: 'false' }) as HTMLTextAreaElement;
        t.value = String(values[k] ?? '');
        t.oninput = () => put(f, t.value, false); t.onchange = () => put(f, t.value, true);
        t.addEventListener('keydown', (e) => e.stopPropagation());
        el = labeled(f, t); sync = () => { if (document.activeElement !== t) t.value = String(values[k] ?? ''); }; break;
      }
      case 'code': {
        const ce = new CodeEditor({ value: String(values[k] ?? ''), lang: f.language ?? 'js', placeholder: f.placeholder, minHeight: f.height ?? (f.rows ? f.rows * 18 + 16 : 160), onChange: (t) => put(f, t, false), toolbar: true });
        ce.textarea.addEventListener('change', () => put(f, ce.value, true));
        el = labeled(f, ce.el); sync = () => { if (document.activeElement !== ce.textarea && ce.value !== String(values[k] ?? '')) ce.value = String(values[k] ?? ''); }; break;
      }
      case 'select': {
        const dd = new Dropdown({ options: optList(opts.get(k) ?? f.options).map((o) => ({ value: o.value, label: o.label, icon: o.icon as IconName | undefined })), value: String(values[k]), title: f.title ?? f.label, width: f.width, onChange: (v) => put(f, v) });
        rebuilders.set(k, () => dd.setOptions(optList(opts.get(k) ?? f.options).map((o) => ({ value: o.value, label: o.label, icon: o.icon as IconName | undefined }))));
        el = labeled(f, dd.el); sync = () => { if (dd.value !== String(values[k])) dd.value = String(values[k]); }; break;
      }
      case 'segmented': case 'radio': {
        const box = h('div', { class: f.type === 'segmented' ? 'seg xf-seg' : 'xf-radio' });
        const draw = () => box.replaceChildren(...optList(opts.get(k) ?? f.options).map((o) => {
          const b = h('button', { class: `${f.type === 'segmented' ? (o.icon && o.label === o.value ? 'icon-btn small' : 'btn small') : 'xf-radio-item'}`, title: o.title ?? o.label, type: 'button' },
            f.type === 'radio' ? h('i', { class: 'xf-dot' }) : null, iconOf(o.icon), f.type === 'segmented' && o.icon && o.label === o.value ? null : h('span', {}, o.label));
          b.dataset.v = o.value; b.onclick = () => put(f, o.value);
          return b;
        }));
        draw(); rebuilders.set(k, draw);
        el = labeled(f, box); sync = () => box.querySelectorAll<HTMLElement>('button').forEach((b) => b.classList.toggle('active', b.dataset.v === String(values[k]))); break;
      }
      case 'list': {
        // Several choices (checkboxes); the value is the array of picked values.
        const box = h('div', { class: 'xf-list' });
        const draw = () => box.replaceChildren(...optList(opts.get(k) ?? f.options).map((o) => {
          const i = h('input', { type: 'checkbox' }) as HTMLInputElement; i.dataset.v = o.value;
          i.onchange = () => { const cur = new Set((values[k] as string[]) ?? []); if (i.checked) cur.add(o.value); else cur.delete(o.value); put(f, [...cur]); };
          return h('label', { class: 'check', title: o.title ?? '' }, i, iconOf(o.icon), h('span', {}, o.label));
        }));
        draw(); rebuilders.set(k, draw);
        el = labeled(f, box); sync = () => box.querySelectorAll<HTMLInputElement>('input').forEach((i) => { i.checked = ((values[k] as string[]) ?? []).includes(i.dataset.v!); }); break;
      }
      case 'color': {
        const read = () => { const v = values[k] as string | { color: string; alpha: number }; return typeof v === 'string' ? { color: v, alpha: 1 } : { color: v?.color ?? '#ffffff', alpha: v?.alpha ?? 1 }; };
        const ci = new ColorInput({ host: colorHost(f.label ?? 'Color', read, (c, a, fin) => put(f, f.alpha ? { color: c, alpha: a } : c, fin), { ed }), noOpacity: !f.alpha });
        el = labeled(f, ci.el); sync = () => ci.sync(); break;
      }
      case 'colorslider': case 'hsv': {
        // Color sliders: the line shows the colors each point gives (the app's color-slider look).
        const base = () => { try { const b = typeof f.base === 'function' ? f.base(values) : f.base; return /^#[0-9a-f]{3,8}$/i.test(String(b)) ? String(b) : '#ff0000'; } catch { return '#ff0000'; } };
        const rel = f.type === 'hsv' ? f.relative !== false : !!f.relative;
        const mk = (label: string, ch: ColorChannel, get: () => number, set: (v: number, fin: boolean) => void, from = base) => {
          const [lo, hi] = channelRange(ch, rel);
          const min = f.type === 'colorslider' && f.min !== undefined ? f.min : lo, max = f.type === 'colorslider' && f.max !== undefined ? f.max : hi;
          return new Slider({ label, title: f.title, get, set, min, max, step: f.step ?? 1, hardMax: max, suffix: ch === 'hue' ? '°' : ch === 'red' || ch === 'green' || ch === 'blue' ? '' : '%', decimals: f.decimals, def: rel ? 0 : undefined, prop: null, track: () => channelTrack(from(), ch, rel, min, max) });
        };
        if (f.type === 'colorslider') {
          const sl = mk(f.label ?? '', f.channel ?? 'hue', num, (v, fin) => put(f, v, fin));
          el = sl.el; sync = () => sl.sync(); break;
        }
        const read = () => { const v = values[k] as { h?: number; s?: number; v?: number } | undefined; return { h: Number(v?.h) || 0, s: Number(v?.s) || 0, v: Number(v?.v) || 0 }; };
        // Each line shows the color as the sliders above it already made it (saturation after the hue turn, …).
        const sls = ([['Hue', 'hue', 'h'], ['Saturation', 'saturation', 's'], ['Brightness', 'value', 'v']] as const).map(([lab, ch, key], i) =>
          mk(lab, ch, () => read()[key], (x, fin) => put(f, { ...read(), [key]: x }, fin), () => {
            const c = read();
            if (!i) return base();
            if (rel) return shiftHsv(base(), i === 1 ? { h: c.h } : { h: c.h, s: c.s });
            const o = hexToHsv(base()); return hsvToHex(c.h, i === 1 ? o.s : c.s, o.v);
          }));
        el = h('div', { class: 'xf-hsv' }, f.label ? h('label', { class: 'xf-label' }, iconOf(f.icon), f.label) : null, ...sls.map((x) => x.el));
        sync = () => sls.forEach((x) => x.sync()); break;
      }
      case 'swatches': {
        // A row of color chips (a live readout, or a picker with `pick`).
        const box = h('div', { class: 'xf-swatches' });
        const list = () => { try { return (typeof f.colors === 'function' ? f.colors(values) : f.colors ?? []).filter((c) => typeof c === 'string'); } catch { return []; } };
        let last = '';
        sync = () => {
          const l = list(), key = `${l.join(',')}|${String(values[k] ?? '')}`;
          if (key === last) return; last = key;
          box.replaceChildren(...(l.length ? l.map((c) => {
            const b = h('button', { class: `xf-chip${f.pick && String(values[k]).toLowerCase() === c.toLowerCase() ? ' active' : ''}`, type: 'button', title: c });
            b.style.background = c;
            if (f.chip) { b.style.width = b.style.height = `${f.chip}px`; }
            if (f.pick) b.onclick = () => put(f, c); else b.tabIndex = -1;
            return b;
          }) : [h('span', { class: 'hint' }, 'No colors')]));
        };
        el = labeled(f, box); break;
      }
      case 'paint': case 'gradient': {
        // Any paint (or a gradient): the app's full color selector (Color, Gradient, Pattern, Image).
        const host: PaintHost = { label: f.label ?? 'Paint', ed, modes: f.type === 'gradient' ? ['gradient'] : ['color', 'gradient', 'pattern', 'image'], allowNone: f.type === 'paint',
          get: () => (values[k] as Paint) ?? { type: 'none' }, set: (p, fin) => put(f, JSON.parse(JSON.stringify(p)), fin), bounds: () => ({ x: 0, y: 0, w: 100, h: 100 }) };
        const ci = new ColorInput({ host });
        el = labeled(f, ci.el); sync = () => ci.sync(); break;
      }
      case 'check': case 'toggle': {
        const i = h('input', { type: 'checkbox', class: f.type === 'toggle' ? 'xf-switch' : '' }) as HTMLInputElement;
        i.onchange = () => put(f, i.checked);
        el = h('label', { class: `check xf${f.type === 'toggle' ? ' xf-toggle' : ''}`, title: f.title ?? '' }, i, iconOf(f.icon), h('span', {}, f.label ?? ''));
        sync = () => { i.checked = !!values[k]; }; break;
      }
      case 'font': {
        const ff = fontField(() => String(values[k] ?? ''), (v) => put(f, v), { title: f.title ?? f.label, width: f.width });
        el = labeled(f, ff.el); sync = () => ff.sync(); break;
      }
      case 'icon': {
        const names = Object.keys(ICONS) as IconName[];
        const db = new DropButton({ items: () => names.map((n) => ({ value: n, label: n, icon: n })), value: () => String(values[k]), pick: (v) => put(f, v), label: () => String(values[k]),
          icon: () => h('span', { class: 'xf-ic' }, svgIcon(ICONS[(values[k] as IconName) in ICONS ? (values[k] as IconName) : 'star'], 14)), title: f.title ?? 'Pick an icon', minWidth: 200 });
        el = labeled(f, db.el); sync = () => db.sync(); break;
      }
      case 'button': {
        const b = h('button', { class: `btn xf-btn${f.style === 'primary' ? ' primary' : f.style === 'danger' ? ' danger' : ''}`, title: f.title ?? '', type: 'button' }, iconOf(f.icon), f.label ?? 'Button');
        b.onclick = async () => { try { await f.onClick?.(values, ui); } catch (e) { console.error(e); } refresh(); };
        el = b; break;
      }
      case 'preview': {
        const cv = h('canvas', { class: 'xf-preview' }) as HTMLCanvasElement;
        cv.style.height = `${f.height ?? 160}px`;
        const draw = () => {
          const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, w = Math.max(1, r.width || cv.clientWidth || 300), hh = f.height ?? 160;
          cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
          const g = cv.getContext('2d'); if (!g) return;
          g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
          try { f.draw?.(g, values, w, hh); } catch (e) { console.error(e); }
        };
        requestAnimationFrame(draw);
        el = labeled(f, cv); sync = draw; break;
      }
      case 'progress': {
        const bar = h('div', { class: 'xf-progress' }, h('i'));
        el = labeled(f, bar); sync = () => { (bar.firstElementChild as HTMLElement).style.width = `${Math.max(0, Math.min(1, num())) * 100}%`; }; break;
      }
      case 'row': {
        el = h('div', { class: 'row xf-row' }, ...(f.fields ?? []).map(one)); break;
      }
      case 'group': {
        const body = h('div', { class: 'xf-group-body' }, ...(f.fields ?? []).map(one));
        const head = h('button', { class: 'xf-group-head', type: 'button' }, svgIcon(ICONS.chevronDown, 11), iconOf(f.icon), h('span', {}, f.label ?? ''));
        const g = h('div', { class: `xf-group${f.collapsed ? ' folded' : ''}` }, head, body);
        head.onclick = () => g.classList.toggle('folded');
        el = g; break;
      }
      case 'tabs': {
        const tabs = f.tabs ?? [];
        const bodies = tabs.map((t) => h('div', { class: 'xf-tab-body' }, ...t.fields.map(one)));
        const heads = tabs.map((t, i) => h('button', { class: 'xf-tab', type: 'button', onclick: () => pick(i) }, iconOf(t.icon), t.label));
        const pick = (i: number) => { heads.forEach((x, j) => x.classList.toggle('active', i === j)); bodies.forEach((x, j) => { x.hidden = i !== j; }); };
        pick(0);
        el = h('div', { class: 'xf-tabs' }, h('div', { class: 'xf-tab-row' }, ...heads), ...bodies); break;
      }
      case 'heading': { const t = h('span', {}); el = h('div', { class: 'plabel xf-heading' }, iconOf(f.icon), t); sync = () => { t.textContent = typeof f.text === 'function' ? safeText(f.text, values) : f.text ?? f.label ?? ''; }; break; }
      case 'note': { const p = h('p', { class: 'hint xf-note' }); el = p; sync = () => { p.textContent = typeof f.text === 'function' ? safeText(f.text, values) : f.text ?? f.label ?? ''; }; break; }
      case 'separator': el = h('hr', { class: 'xf-sep' }); break;
      default: el = h('div', { class: 'hint' }, `Unknown field type "${(f as ExtField).type}"`);
    }
    if (f.width && f.type !== 'number') el.style.width = `${f.width}px`;
    built.push({ el, sync, f });
    return el;
  };

  const el = h('div', { class: 'xf-form' }, ...fields.map(one));
  refresh();
  return { el, ui };
}
