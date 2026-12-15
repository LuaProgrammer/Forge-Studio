// New Composition (VectorForge's New Document window): category tabs along the top, preset cards, and Preset Details
// on the right. One component in two sizes: `page` fills the Home page (Recent files, saved Projects, Demos and a
// search), `dialog` is the compact window of Ctrl+N and the + tab.
import { MAX_SIDE } from '../../core/limits';
import { openFileDialog, openRecent, openStoredProject } from '../../app/open';
import { hex2rgba, rgba2hex } from '../../core/color';
import { Docs } from '../../core/documents';
import { newProject } from '../../core/model/project';
import { clamp, fmtNum, h } from '../../core/util';
import { deleteProjectCopy, listProjects } from '../../io/persistence';
import { editedAgo, listRecents, removeRecent, type RecentDoc } from '../../io/recents';
import { Prefs, setPrefs } from '../../state/prefs';
import { pickColor } from '../components/color-popup';
import { confirmBox } from '../components/dialog';
import { Dropdown } from '@forge/controls/dropdown';
import { NumberBox } from '@forge/controls/numbox';
import { contextMenu } from '../ctxmenu';
import { icon } from '../icons';
import { demoCards } from './demo-cards';
import { PRESET_TABS, type CompPreset } from './presets';

export interface CompSpec { name: string; w: number; h: number; fps: number; duration: number; bg: string | null }

/** "Untitled-n", the first number no open composition has. */
export function nextName() {
  const used = Docs.list.map((d) => /^Untitled-(\d+)$/.exec(Docs.name(d))?.[1]).filter(Boolean).map(Number);
  return `Untitled-${used.length ? Math.max(...used) + 1 : 1}`;
}
export const startSpec = (): CompSpec => ({ name: nextName(), w: 256, h: 256, fps: 30, duration: 2, bg: null, ...(Prefs.lastComp ?? {}) });

export function createComposition(s: CompSpec) {
  const size = { w: s.w, h: s.h, fps: s.fps, duration: s.duration };
  setPrefs({ lastComp: { ...size, bg: s.bg }, recentSizes: [size, ...Prefs.recentSizes.filter((r) => !(r.w === s.w && r.h === s.h && r.fps === s.fps && r.duration === s.duration))].slice(0, 8) });
  Docs.open(newProject({ name: s.name.trim() || 'Untitled', ...size, bg: s.bg ? hex2rgba(s.bg, 1) : null }));
}

export function newView(o: { variant: 'page' | 'dialog'; done: (s: CompSpec) => void; close?: () => void }) {
  const page = o.variant === 'page';
  const st = startSpec();
  const tabsOf: [string, string][] = [...(page ? [['files', 'Recent'], ['projects', 'Projects'], ['demos', 'Demos']] : [['recent', 'Recent']]) as [string, string][], ['saved', 'Saved'], ...PRESET_TABS.map((t) => [t.id, t.name] as [string, string])];
  let cat = page ? 'files' : Prefs.recentSizes.length || listRecents().length ? 'recent' : 'roblox';
  let picked = '', query = '';
  /** The preset being named (the save button beside the name). */
  let naming: string | null = null;

  const tabs = h('div', { class: 'ndx-tabs' }), grid = h('div', { class: 'ndx-grid' }), side = h('div', { class: 'ndx-side' });
  const match = (name: string) => !query || name.toLowerCase().includes(query);
  const sizeText = (p: { w: number; h: number; fps?: number; duration?: number }) => `${p.w} × ${p.h} px${p.fps ? ` · ${p.fps} fps · ${fmtNum(p.duration ?? 0, 2)} s` : ''}`;

  const presets = (): CompPreset[] => cat === 'recent' ? Prefs.recentSizes.map((r) => ({ ...r, name: `${r.w} × ${r.h}` }))
    : cat === 'saved' ? Prefs.compPresets.map((p) => ({ ...p, mine: true })) : PRESET_TABS.find((t) => t.id === cat)?.presets ?? [];
  const art = (p: CompPreset) => {
    const big = page ? 1.2 : 0.82, k = Math.min(110 * big / p.w, 74 * big / p.h);
    return h('span', { class: 'ndx-art' }, h('span', { class: 'ndx-page', style: `width:${Math.max(14, p.w * k)}px;height:${Math.max(14, p.h * k)}px` }));
  };
  const head = (label: string, n: number, note?: string) => h('div', { class: 'ndx-head' }, h('span', null, `${label} (${n})`), note ? h('span', { class: 'hint' }, note) : null);
  const empty = (text: string) => h('p', { class: 'hint ndx-empty' }, text);

  const pick = (p: CompPreset, key: string) => {
    picked = key;
    st.w = p.w; st.h = p.h;
    if (p.fps) st.fps = p.fps;
    if (p.duration) st.duration = p.duration;
    paintGrid(); paintSide();
  };
  const ok = () => { const out = { ...st, name: st.name.trim() || 'Untitled' }; o.close?.(); o.done(out); };

  /** Recent files as thumbnail cards; one that's open in a tab says so, and clicking it goes to that tab. */
  const fileCards = (list: RecentDoc[]) => h('div', { class: 'ndx-cards files' }, list.map((r) => {
    const open = Docs.findOpen({ uid: r.id, path: r.path }) >= 0;
    const go = () => { o.close?.(); void openRecent(r); };
    const card = h('button', { class: `ndx-card file${open ? ' is-open' : ''}`, title: `${r.name} · ${sizeText(r)}${r.path ? `\n${r.path}` : ''}${open ? '\nAlready open: click to go to its tab' : ''}`, onclick: go },
      h('span', { class: 'ndx-art thumb' }, r.thumb ? h('img', { src: r.thumb, alt: '', draggable: 'false' }) : h('span', { class: 'ndx-page' }), open ? h('i', { class: 'ndx-open' }, 'Open') : null),
      h('b', null, r.name), h('small', null, editedAgo(r.edited)));
    card.oncontextmenu = (e) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [{ head: r.name }, { label: open ? 'Go to its tab' : 'Open', icon: 'folder', run: go }, ...(r.path ? [{ label: r.path, disabled: true }] : []), null,
        { label: 'Remove from recent files', icon: 'close', run: () => void removeRecent(r.id).then(() => paintGrid()) }]);
    };
    return card;
  }));

  const presetCards = (list: CompPreset[]) => h('div', { class: 'ndx-cards' }, list.map((p, i) => {
    const key = `${cat}:${i}`;
    const card = h('button', { class: `ndx-card${picked === key ? ' on' : ''}`, title: sizeText(p), onclick: () => pick(p, key), ondblclick: () => { pick(p, key); ok(); } }, art(p), h('b', null, p.name), h('small', null, sizeText(p)));
    if (p.mine) card.oncontextmenu = (e) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [{ head: p.name }, { label: 'Open', icon: 'newDoc', run: () => { pick(p, key); ok(); } }, null,
        { label: 'Delete', icon: 'trash', sub: [{ label: `Delete “${p.name}”`, run: () => { setPrefs({ compPresets: Prefs.compPresets.filter((x) => x.name !== p.name) }); paintGrid(); } }] }]);
    };
    return card;
  }));

  const projectCards = async () => {
    grid.replaceChildren(head('PROJECTS', 0), empty('Loading…'));
    const list = (await listProjects()).filter((p) => match(p.name));
    if (cat !== 'projects') return;
    grid.replaceChildren(head('PROJECTS', list.length), list.length ? h('div', { class: 'ndx-cards' }, list.map((p) => {
      const card = h('button', { class: 'ndx-card', title: p.name, onclick: () => void openStoredProject(p.name) },
        h('span', { class: 'ndx-art' }, h('span', { class: 'ndx-proj', html: icon('docSetup', 30) })), h('b', null, p.name), h('small', null, `${editedAgo(p.modified)} · ${Math.max(1, Math.round(p.size / 1024))} KB`));
      card.oncontextmenu = (e) => {
        e.preventDefault();
        contextMenu(e.clientX, e.clientY, [{ head: p.name }, { label: 'Open', icon: 'folder', run: () => void openStoredProject(p.name) }, null,
          { label: 'Delete from the app…', icon: 'trash', run: async () => { if (await confirmBox('Delete project', `Delete the app’s copy of “${p.name}”? Files you saved elsewhere stay.`, 'Delete')) { await deleteProjectCopy(p.name); void paintGrid(); } } }]);
      };
      return card;
    })) : empty('Compositions you save (Ctrl+S) show up here.'));
  };

  function paintGrid() {
    if (cat === 'projects') { void projectCards(); return; }
    if (cat === 'demos') { const cards = demoCards(match); grid.replaceChildren(head('DEMOS', cards.length, 'Each opens in a new tab'), h('div', { class: 'ndx-cards files' }, cards)); return; }
    if (cat === 'files') {
      const list = listRecents().filter((r) => match(r.name));
      grid.replaceChildren(head('YOUR RECENT FILES', list.length), list.length ? fileCards(list) : empty(query ? 'No file matches.' : 'Files you open or make show up here. Pick a size from the tabs to start one.'));
      return;
    }
    const list = presets().filter((p) => match(p.name));
    const files = cat === 'recent' ? listRecents().filter((r) => match(r.name)).slice(0, 12) : [];
    const title = cat === 'recent' ? 'RECENT SIZES' : tabsOf.find(([k]) => k === cat)![1].toUpperCase();
    grid.replaceChildren(...(files.length ? [head('RECENT FILES', files.length), fileCards(files)] : []), head(title, list.length, cat === 'saved' ? 'Save one with the icon beside the name' : undefined),
      list.length ? presetCards(list) : empty(cat === 'saved' ? 'No saved presets yet.' : 'Nothing here yet: compositions you make show up here.'));
  }
  const paintTabs = () => tabs.replaceChildren(...tabsOf.map(([k, label]) => h('button', { class: `ndx-tab${cat === k ? ' on' : ''}`, 'data-tab': k, onclick: () => { cat = k; paintTabs(); paintGrid(); } },
    k === 'recent' || k === 'files' ? h('span', { html: icon('undo', 13) }) : null, label)));

  /* ----- the details on the right ----- */
  const lab = (text: string) => h('div', { class: 'ndx-lab' }, text);
  const num = (get: () => number, set: (v: number) => void, x: { min: number; max: number; suffix: string; decimals?: number; presets?: number[] }) =>
    new NumberBox({ get, set: (v, final) => { set(clamp(v, x.min, x.max)); if (final) paintSide(); }, min: x.min, max: x.max, suffix: x.suffix, decimals: x.decimals ?? 0, presets: x.presets, cls: 'ndx-num', live: false }).el;

  function paintSide() {
    const name = h('input', { type: 'text', value: st.name, class: 'ndx-name', spellcheck: 'true' }) as HTMLInputElement;
    name.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); ok(); } };
    name.oninput = () => { st.name = name.value; };
    const savePreset = h('button', { class: 'ibtn', title: 'Save these settings as a preset (Saved tab)', html: icon('download', 16), onclick: () => { naming = naming === null ? `${st.w} × ${st.h}` : null; paintSide(); } });

    let naamRow: HTMLElement | null = null;
    if (naming !== null) {
      const box = h('input', { type: 'text', class: 'inp', value: naming, spellcheck: 'true', title: 'Preset name' }) as HTMLInputElement;
      const keep = () => {
        const n = box.value.trim();
        if (!n) return;
        setPrefs({ compPresets: [...Prefs.compPresets.filter((x) => x.name !== n), { name: n, w: st.w, h: st.h, fps: st.fps, duration: st.duration }] });
        naming = null; cat = 'saved'; paintTabs(); paintGrid(); paintSide();
      };
      box.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); keep(); } if (e.key === 'Escape') { naming = null; paintSide(); } };
      naamRow = h('div', { class: 'ndx-preset' }, box, h('button', { class: 'btn sm', onclick: keep }, 'Save preset'));
      requestAnimationFrame(() => box.select());
    }

    const turn = (landscape: boolean) => { if ((st.w >= st.h) === landscape) return; [st.w, st.h] = [st.h, st.w]; picked = ''; paintGrid(); paintSide(); };
    const orient = h('div', { class: 'ndx-orient' },
      h('button', { class: `ndx-or${st.h > st.w ? ' on' : ''}`, title: 'Portrait', onclick: () => turn(false) }, h('i', { class: 'p' })),
      h('button', { class: `ndx-or${st.w > st.h ? ' on' : ''}`, title: 'Landscape', onclick: () => turn(true) }, h('i', { class: 'l' })));
    const swatch = h('button', { class: 'ndx-sw', title: 'Background color', onclick: () => pickColor(hex2rgba(st.bg ?? '#1e1e1e', 1), (c) => { st.bg = rgba2hex(c); (swatch.firstChild as HTMLElement).style.background = st.bg; bg.value = 'color'; }, () => paintSide()) }, h('i', { style: st.bg ? `background:${st.bg}` : '' }));
    const bg = new Dropdown({ options: [{ value: 'none', label: 'Transparent' }, { value: 'color', label: 'Color' }], value: st.bg ? 'color' : 'none', editable: false, onChange: (v) => { st.bg = v === 'none' ? null : st.bg ?? '#1e1e1e'; paintSide(); } });

    const details = h('div', { class: 'ndx-details' },
      h('div', { class: 'ndx-h' }, 'PRESET DETAILS'),
      h('div', { class: 'ndx-namerow' }, name, savePreset), naamRow,
      lab('Width'), num(() => st.w, (v) => { st.w = Math.round(v); picked = ''; }, { min: 1, max: MAX_SIDE, suffix: ' px' }),
      h('div', { class: 'ndx-two' }, lab('Height'), lab('Orientation')),
      h('div', { class: 'ndx-two' }, num(() => st.h, (v) => { st.h = Math.round(v); picked = ''; }, { min: 1, max: MAX_SIDE, suffix: ' px' }), orient),
      lab('Frame rate'), num(() => st.fps, (v) => { st.fps = Math.round(v); }, { min: 1, max: 120, suffix: ' fps', presets: [12, 15, 24, 30, 60] }),
      lab(`Length (${Math.round(st.duration * st.fps)} frames)`), num(() => st.duration, (v) => { st.duration = v; }, { min: 0.05, max: 600, suffix: ' s', decimals: 2 }),
      lab('Background contents'), h('div', { class: 'ndx-bgrow' }, bg.el, swatch));
    // The buttons stay put at the bottom; only the details scroll when they don't fit.
    side.replaceChildren(details, h('div', { class: 'ndx-btns' },
      h('button', { class: 'btn primary', onclick: ok }, 'Create'),
      page ? h('button', { class: 'btn', onclick: () => void openFileDialog() }, 'Open…') : h('button', { class: 'btn', onclick: () => o.close?.() }, 'Close')));
  }

  paintTabs(); paintGrid(); paintSide();
  const main = h('div', { class: 'ndx-main' }, tabs, grid);
  if (page) {
    const find = h('input', { type: 'search', class: 'ndx-find', placeholder: 'Search recent files, projects, demos and presets' }) as HTMLInputElement;
    find.oninput = () => { query = find.value.trim().toLowerCase(); paintGrid(); };
    main.append(h('div', { class: 'ndx-foot' }, h('span', { html: icon('search', 15) }), find, h('button', { class: 'btn ndx-openfile', onclick: () => void openFileDialog() }, h('span', { html: icon('folder', 14) }), 'Open file…')));
  }
  return { el: h('div', { class: `ndx ${o.variant}` }, main, side), ok };
}
