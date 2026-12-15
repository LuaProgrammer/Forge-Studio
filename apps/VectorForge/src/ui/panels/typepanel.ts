// Properties › OpenType (Illustrator's OpenType and Character panels, Inkscape's Text › Variants): case, kerning,
// word spacing, ligatures and other features, figures, stylistic sets, variable-font axes, and the Glyphs window.
// Features the font doesn't have are grayed out once the font file has been read.
import type { Editor } from '../../core/editor';
import type { TextNode, VNode } from '@forge/drawing/model/types';
import { faceInfo, faceState, glyphPreview, type FaceInfo } from '@forge/drawing/geometry/typeset';
import { h, toast } from '../dom';
import { selectField, sliderField, type FieldBinding } from '../fields';
import { modal } from '../dialogs';

/** On/off features with their names (the default-on ones are on unless switched off). */
const FEATURES: { tag: string; label: string; title: string; on?: boolean }[] = [
  { tag: 'liga', label: 'Ligatures', title: 'Standard ligatures (fi, fl, ff…)', on: true },
  { tag: 'calt', label: 'Contextual', title: 'Contextual alternates: letters that change with their neighbors', on: true },
  { tag: 'dlig', label: 'Discretionary', title: 'Discretionary ligatures (ct, st…): decorative, off by default' },
  { tag: 'swsh', label: 'Swash', title: 'Swash letters: decorative tails and flourishes' },
  { tag: 'salt', label: 'Alternates', title: 'Stylistic alternates: the font’s other forms of some letters' },
  { tag: 'frac', label: 'Fractions', title: 'Fractions: 1/2 becomes ½. In most fonts it also raises other digits in the text, so use it on the fraction alone (a text of its own)' },
  { tag: 'ordn', label: 'Ordinals', title: 'Ordinals: 1st, 2nd with raised letters' },
  { tag: 'sups', label: 'Superscript', title: 'Superscript: raised small letters and figures' },
  { tag: 'subs', label: 'Subscript', title: 'Subscript: lowered small letters and figures' },
  { tag: 'zero', label: 'Slashed 0', title: 'Slashed zero: tells 0 from O' },
  { tag: 'case', label: 'Case forms', title: 'Case-sensitive forms: punctuation moved up to sit with capitals' },
];

export interface TypeCtx { ed: Editor; id: string; commit: (label: string) => void; schedule: () => void; bindings: FieldBinding[] }

/** The OpenType section's rows. */
export function typeRows(c: TypeCtx): HTMLElement[] {
  const s = c.ed.store, get = () => s.get<TextNode>(c.id)!;
  const set = (p: Partial<TextNode>, f: boolean, label = 'Type') => { s.update(c.id, p as Partial<VNode>); c.ed.requestRender(); if (f) c.commit(label); };
  const ot = () => get().ot ?? {};
  const setOt = (tag: string, v: number | undefined, label: string) => {
    const next = { ...ot() };
    if (v === undefined) delete next[tag]; else next[tag] = v;
    set({ ot: Object.keys(next).length ? next : undefined }, true, label);
    c.schedule();
  };
  const info = faceInfo(get()), state = faceState(get());
  const has = (tag: string) => !info || info.features.some((f) => f.tag === tag);
  const rows: HTMLElement[] = [];

  // Case, kerning, word spacing (these work with any font).
  const caps = selectField('Case', [['none', 'As typed'], ['upper', 'UPPERCASE'], ['lower', 'lowercase'], ['title', 'Title Case'], ['small', 'Small Caps'], ['allsmall', 'All Small Caps']],
    () => get().caps ?? 'none', (v) => set({ caps: v === 'none' ? undefined : v }, true, 'Case'));
  c.bindings.push(...caps.bindings);
  const ws = sliderField('Word spacing', () => get().wordSpacing ?? 0, (v, f) => set({ wordSpacing: v ? v : undefined }, f, 'Word spacing'), -20, 100, 0.5, 'px');
  c.bindings.push(...ws.bindings);
  const kern = chip('Kerning', 'The font’s own spacing between letter pairs (AV, To…)', get().kerning !== false, true, () => { set({ kerning: get().kerning === false ? undefined : false }, true, 'Kerning'); c.schedule(); });
  rows.push(caps.el, ws.el);

  // Feature switches.
  const chips = FEATURES.map((f) => {
    const on = f.on ? ot()[f.tag] !== 0 : (ot()[f.tag] ?? 0) > 0;
    return chip(f.label, has(f.tag) ? f.title : `${f.title} — not in this font`, on, has(f.tag), () => setOt(f.tag, f.on ? (on ? 0 : undefined) : (on ? undefined : 1), f.label));
  });
  rows.push(h('div', { class: 'ot-chips' }, kern, ...chips));

  // Figures: style and spacing.
  const figs = selectField('Figures', [['auto', 'Default figures'], ['lnum', has('lnum') ? 'Lining (capital height)' : 'Lining — not in font'], ['onum', has('onum') ? 'Old-style (lowercase height)' : 'Old-style — not in font']],
    () => (ot().onum ? 'onum' : ot().lnum ? 'lnum' : 'auto'), (v) => { const next = { ...ot() }; delete next.onum; delete next.lnum; if (v !== 'auto') next[v] = 1; set({ ot: Object.keys(next).length ? next : undefined }, true, 'Figures'); });
  const spacing = selectField('Spacing', [['auto', 'Default spacing'], ['pnum', has('pnum') ? 'Proportional' : 'Proportional — not in font'], ['tnum', has('tnum') ? 'Tabular (for columns)' : 'Tabular — not in font']],
    () => (ot().tnum ? 'tnum' : ot().pnum ? 'pnum' : 'auto'), (v) => { const next = { ...ot() }; delete next.tnum; delete next.pnum; if (v !== 'auto') next[v] = 1; set({ ot: Object.keys(next).length ? next : undefined }, true, 'Figure spacing'); });
  c.bindings.push(...figs.bindings, ...spacing.bindings);
  rows.push(h('div', { class: 'row' }, figs.el, spacing.el));

  // Stylistic sets: the ones the font has, with their own names.
  const sets = info ? info.features.filter((f) => /^ss\d\d$/.test(f.tag)).sort((a, b) => a.tag.localeCompare(b.tag)) : [];
  if (sets.length) rows.push(h('div', { class: 'ot-lab' }, 'Stylistic sets'), h('div', { class: 'ot-chips' }, ...sets.map((f) => {
    const on = (ot()[f.tag] ?? 0) > 0, n = +f.tag.slice(2);
    return chip(f.name ? `${n}: ${f.name}` : `Set ${n}`, f.name ? `Stylistic set ${n}: ${f.name}` : `Stylistic set ${n} (${f.tag})`, on, true, () => setOt(f.tag, on ? undefined : 1, `Stylistic set ${n}`));
  })));
  // Character variants (cv01…) are listed the same way.
  const cvs = info ? info.features.filter((f) => /^cv\d\d$/.test(f.tag)).sort((a, b) => a.tag.localeCompare(b.tag)) : [];
  if (cvs.length) rows.push(h('div', { class: 'ot-lab' }, 'Character variants'), h('div', { class: 'ot-chips' }, ...cvs.map((f) => {
    const on = (ot()[f.tag] ?? 0) > 0;
    return chip(f.tag.toUpperCase(), `Character variant ${+f.tag.slice(2)}`, on, true, () => setOt(f.tag, on ? undefined : 1, `Character variant ${+f.tag.slice(2)}`));
  })));

  // Variable axes.
  if (info?.axes.length) {
    rows.push(h('div', { class: 'ot-lab' }, 'Variable font'));
    for (const a of info.axes) {
      const sl = sliderField(a.name, () => get().axes?.[a.tag] ?? (a.tag === 'wght' ? Math.max(a.min, Math.min(a.max, get().fontWeight)) : a.def), (v, f) => {
        const next = { ...(get().axes ?? {}), [a.tag]: Math.round(v * 100) / 100 };
        set({ axes: next }, f, a.name);
      }, a.min, a.max, a.max - a.min > 20 ? 1 : 0.1);
      sl.slider.el.title = `${a.name} (${a.tag}): ${a.min} to ${a.max}, default ${a.def}`;
      c.bindings.push(...sl.bindings);
      rows.push(sl.el);
    }
    if (get().axes) rows.push(h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => { set({ axes: undefined }, true, 'Reset axes'); c.schedule(); } }, 'Reset axes')));
  }

  // Where the font stands, and the Glyphs window.
  const note = state === 'missing' ? 'Features and variable axes need the font file: this font wasn’t found on this computer (generic names like system-ui use Segoe UI). Pick an installed font.'
    : state === 'loading' ? 'Reading the font… its stylistic sets and axes show in a moment.'
      : info ? `${info.family} ${info.style}: ${info.features.length} features${info.axes.length ? `, ${info.axes.length} variable ${info.axes.length === 1 ? 'axis' : 'axes'}` : ''}.` : '';
  rows.push(h('div', { class: 'row' },
    h('button', { class: 'btn small', title: 'Every character of this font: click one to type it', onclick: () => openGlyphs(c.ed, c.id) }, 'Glyphs…'),
    note ? h('span', { class: 'hint ot-note' }, note) : null));
  return rows;
}

function chip(label: string, title: string, on: boolean, enabled: boolean, run: () => void): HTMLElement {
  const b = h('button', { class: `chip ot-chip${on ? ' active' : ''}${enabled ? '' : ' off'}`, title }, label) as HTMLButtonElement;
  b.onclick = () => { if (enabled || on) run(); };
  return b;
}

// ───── Glyphs window (Illustrator's Glyphs panel) ─────

const RECENT_KEY = 'vf.glyphs.recent';
const CATS: [string, string, (cp: number) => boolean][] = [
  ['all', 'All', () => true],
  ['letters', 'Letters', (cp) => /\p{L}/u.test(String.fromCodePoint(cp))],
  ['numbers', 'Numbers', (cp) => /\p{N}/u.test(String.fromCodePoint(cp))],
  ['punct', 'Punctuation', (cp) => /\p{P}/u.test(String.fromCodePoint(cp))],
  ['symbols', 'Symbols', (cp) => /\p{S}/u.test(String.fromCodePoint(cp))],
  ['arrows', 'Arrows', (cp) => cp >= 0x2190 && cp <= 0x21ff],
];

/** Every character of the selected text's font; a click types it where the text caret is (else adds it to the end). */
export function openGlyphs(ed: Editor, id: string) {
  const t = ed.store.get<TextNode>(id);
  if (!t) return;
  const info: FaceInfo | null = faceInfo(t);
  if (!info) { toast(faceState(t) === 'loading' ? 'Reading the font, try again in a moment' : 'This font’s file wasn’t found on this computer, so its glyphs can’t be listed'); return; }
  let cat = 'all', q = '';
  const recent = (): number[] => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as number[]; } catch { return []; } };
  const grid = h('div', { class: 'gl-grid' }), recentRow = h('div', { class: 'gl-recent' });
  const search = h('input', { type: 'search', placeholder: 'Find: a character, a name like U+00E9, or a code', class: 'gl-search' }) as HTMLInputElement;
  const tabs = h('div', { class: 'seg gl-cats' }, ...CATS.map(([k, label]) => {
    const b = h('button', { class: `btn small${k === cat ? ' active' : ''}` }, label);
    b.onclick = () => { cat = k; tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); fill(); };
    return b;
  }));
  const insert = (cp: number) => {
    const ch = String.fromCodePoint(cp);
    // Typing in the text on the canvas (or in Properties): at the caret.
    const ae = document.activeElement as HTMLElement | null;
    if (lastEditor && document.body.contains(lastEditor)) {
      lastEditor.focus();
      if (lastRange) { const sel = getSelection(); sel?.removeAllRanges(); sel?.addRange(lastRange); }
      document.execCommand('insertText', false, ch);
      lastRange = getSelection()?.rangeCount ? getSelection()!.getRangeAt(0).cloneRange() : null;
    } else if (ae?.isContentEditable) document.execCommand('insertText', false, ch);
    else {
      const cur = ed.store.get<TextNode>(id);
      if (!cur) return;
      ed.store.update(id, { text: cur.text + ch } as Partial<VNode>);
      ed.store.commit('Insert glyph');
      ed.requestRender();
    }
    localStorage.setItem(RECENT_KEY, JSON.stringify([cp, ...recent().filter((x) => x !== cp)].slice(0, 16)));
    drawRecent();
  };
  const cell = (cp: number) => {
    const d = glyphPreview(info, cp);
    const b = h('button', { class: 'gl-cell', title: `${String.fromCodePoint(cp)}  U+${cp.toString(16).toUpperCase().padStart(4, '0')} — click to type it` });
    b.innerHTML = `<svg viewBox="0 0 100 100"><path d="${d}"/></svg>`;
    // Keep the caret in the text being typed while clicking.
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.onclick = () => insert(cp);
    return b;
  };
  const drawRecent = () => { const r = recent().filter((cp) => info.unicodes().includes(cp)); recentRow.replaceChildren(...(r.length ? [h('span', { class: 'hint' }, 'Recent'), ...r.map(cell)] : [])); };
  const fill = () => {
    const test = CATS.find((x) => x[0] === cat)![2];
    const qq = q.trim();
    const hex = /^(u\+|0x)?([0-9a-f]{2,6})$/i.exec(qq);
    const list = info.unicodes().filter((cp) => cp > 32 && test(cp) && (!qq || String.fromCodePoint(cp) === qq || (hex && cp === parseInt(hex[2], 16)) || (qq.length > 1 && cp.toString(16).includes(qq.toLowerCase().replace(/^u\+/, '')))));
    // Big fonts: the first 1500 (search narrows them down).
    grid.replaceChildren(...list.slice(0, 1500).map(cell), ...(list.length > 1500 ? [h('p', { class: 'hint' }, `${list.length - 1500} more: search to find them`)] : []));
  };
  search.oninput = () => { q = search.value; fill(); };
  drawRecent(); fill();
  modal(`Glyphs — ${info.family} ${info.style}`, h('div', { class: 'gl-win' }, h('div', { class: 'row' }, search), tabs, recentRow, grid,
    h('p', { class: 'hint' }, 'Click a glyph to type it where the caret is in the text you are editing (double-click the text first), or to add it to the end of the selected text.')), { icon: 'text', resizable: true });
}

// The last text box typed in, and where its caret was (the Glyphs window types there).
let lastEditor: HTMLElement | null = null;
let lastRange: Range | null = null;
if (typeof document !== 'undefined') document.addEventListener('selectionchange', () => {
  const sel = getSelection();
  const n = sel?.focusNode, el = (n instanceof HTMLElement ? n : n?.parentElement)?.closest<HTMLElement>('.text-editor, .text-content');
  if (el && sel?.rangeCount) { lastEditor = el; lastRange = sel.getRangeAt(0).cloneRange(); }
});
