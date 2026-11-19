// The start page (Figma's Recents), shown in the Home tab — the first tab of the document strip. It opens when the
// app starts (unless turned off), when the last document is closed, and from the Home tab. Recently viewed documents
// show as cards with their thumbnail and when they were last edited; Saved projects are the app's own storage;
// Presets start a new document at a size.
import { BRAND } from '../brand';
import { listProjects, type ProjectEntry } from '../io/project';
import { editedAgo, listRecents, onRecents, removeRecent, type RecentDoc } from '../io/recents';
import { DOC_PRESETS, type DocSpec } from './dialogs';
import { contextMenu } from './ctxmenu';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { PREFS, setPrefs } from './prefs';
import { Dropdown } from './components/dropdown';
import { openList } from './components/listpop';
import { searchField } from './fields';
import type { Unit } from '../core/units';

export interface StartHooks {
  newDoc: (spec?: Partial<DocSpec>) => void;
  newDialog: () => void;
  openProject: (name: string) => void;
  openFile: () => void;
  openRecent: (r: RecentDoc) => void;
  importSvg: () => void;
  shortcuts: () => void;
}

type Tab = 'recent' | 'projects' | 'presets';
type Filter = 'all' | 'saved' | 'unsaved';
type Sort = 'edited' | 'name' | 'size';
const VIEW = { tab: 'recent' as Tab, filter: 'all' as Filter, sort: 'edited' as Sort, q: '' };

export class StartPage {
  readonly el: HTMLDivElement;
  private body: HTMLElement;
  private tabsEl: HTMLElement;
  private projects: ProjectEntry[] = [];
  private timer = 0;

  constructor(private hooks: StartHooks) {
    const pill = (icon: IconName, label: string, run: (b: HTMLElement) => void, cls = '') => { const b: HTMLButtonElement = h('button', { class: `hm-pill ${cls}`.trim(), onclick: () => run(b) }, h('i', { class: 'hm-pill-ic' }, svgIcon(ICONS[icon], 13)), h('span', {}, label)); return b; };
    const presetMenu = (b: HTMLElement) => openList(b, [...(PREFS.docPresets ?? []).map((p, i) => ({ value: `u${i}`, label: p.name, note: `${p.w} × ${p.h}` })), ...DOC_PRESETS.map((p, i) => ({ value: `p${i}`, label: p.name, note: `${p.w} × ${p.h}` }))],
      { pick: (v) => { const p = v[0] === 'u' ? PREFS.docPresets![+v.slice(1)] : DOC_PRESETS[+v.slice(1)]; this.hooks.newDoc({ width: p.w, height: p.h, unit: ('unit' in p ? p.unit : 'px') as Unit }); }, minWidth: 220 });
    const more = (b: HTMLElement) => {
      const r = b.getBoundingClientRect();
      contextMenu(r.right - 220, r.bottom + 4, [
        { label: 'Import SVG as a new document…', icon: 'download', run: () => this.hooks.importSvg() },
        { label: 'Saved projects', icon: 'folder', run: () => this.setTab('projects') },
        null,
        { label: 'Show Home when the app opens', check: PREFS.startScreen !== false, run: () => setPrefs({ startScreen: PREFS.startScreen === false }) },
        { label: 'Clear recent files', icon: 'trash', run: () => { for (const x of listRecents()) void removeRecent(x.id); } },
      ]);
    };
    const head = h('div', { class: 'hm-head' },
      h('div', { class: 'hm-title' }, h('span', { class: 'hm-logo' }, BRAND.badge), h('b', {}, 'Recents')),
      h('div', { class: 'hm-pills' },
        pill('newDoc', 'New design', () => this.hooks.newDialog(), 'accent'),
        pill('folder', 'Open file', () => this.hooks.openFile()),
        pill('docSetup', 'From preset', presetMenu, 'violet'),
        pill('more', 'More', more, 'more')));
    this.tabsEl = h('div', { class: 'hm-tabs' });
    const search = searchField('Search files', (q) => { VIEW.q = q; this.fill(); }, 'hm-search');
    search.value = VIEW.q;
    const filter = new Dropdown({ options: [{ value: 'all', label: 'All files' }, { value: 'saved', label: 'Saved to a file' }, { value: 'unsaved', label: 'Never saved' }], value: VIEW.filter, editable: false, cls: 'hm-dd', title: 'Which files', onChange: (v) => { VIEW.filter = v as Filter; this.fill(); } });
    const sort = new Dropdown({ options: [{ value: 'edited', label: 'Last edited' }, { value: 'name', label: 'Name' }, { value: 'size', label: 'Size' }], value: VIEW.sort, editable: false, cls: 'hm-dd', title: 'Sort by', onChange: (v) => { VIEW.sort = v as Sort; this.fill(); } });
    const grid = h('button', { class: 'hm-view', title: 'Grid' }, svgIcon(ICONS.grid, 14));
    const list = h('button', { class: 'hm-view', title: 'List' }, svgIcon(ICONS.menu, 14));
    const view = () => { grid.classList.toggle('on', PREFS.homeList !== true); list.classList.toggle('on', PREFS.homeList === true); };
    grid.onclick = () => { setPrefs({ homeList: false }); view(); this.fill(); };
    list.onclick = () => { setPrefs({ homeList: true }); view(); this.fill(); };
    view();
    this.body = h('div', { class: 'hm-body' });
    const help = h('button', { class: 'hm-help', title: 'Keyboard shortcuts', onclick: () => this.hooks.shortcuts() }, '?');
    this.el = h('div', { class: 'home-page' },
      head,
      h('div', { class: 'hm-bar' }, this.tabsEl, h('span', { class: 'spacer' }), search, filter.el, sort.el, h('div', { class: 'hm-views' }, grid, list)),
      this.body, help);
    onRecents(() => { if (this.el.isConnected) this.fill(); });
    this.drawTabs();
  }

  /** Called when the Home tab shows: fresh lists, and "edited … ago" keeps up while it stays open. */
  async show() {
    this.fill();
    clearInterval(this.timer);
    this.timer = window.setInterval(() => { if (this.el.isConnected && VIEW.tab === 'recent') this.fill(); }, 30000);
    try { this.projects = await listProjects(); } catch { this.projects = []; }
    if (VIEW.tab === 'projects') this.fill();
  }
  hide() { clearInterval(this.timer); }

  private setTab(t: Tab) { VIEW.tab = t; this.drawTabs(); this.fill(); }
  private drawTabs() {
    const tab = (t: Tab, label: string) => h('button', { class: `hm-tab${VIEW.tab === t ? ' on' : ''}`, onclick: () => this.setTab(t) }, label);
    this.tabsEl.replaceChildren(tab('recent', 'Recently viewed'), tab('projects', 'Saved projects'), tab('presets', 'Presets'));
  }

  private fill() {
    const q = VIEW.q.trim().toLowerCase(), listView = PREFS.homeList === true;
    const wrap = h('div', { class: listView ? 'hm-list' : 'hm-grid' });
    if (VIEW.tab === 'recent') {
      let items = listRecents().filter((r) => (!q || r.name.toLowerCase().includes(q)) && (VIEW.filter === 'all' || (VIEW.filter === 'saved') === !!r.path));
      if (VIEW.sort === 'name') items = items.sort((a, b) => a.name.localeCompare(b.name));
      if (VIEW.sort === 'size') items = items.sort((a, b) => b.w * b.h - a.w * a.h);
      wrap.append(...items.map((r) => this.card(r)));
      if (!items.length) { this.body.replaceChildren(this.empty(q ? 'No file matches your search.' : 'Files you open or make show up here.')); return; }
    } else if (VIEW.tab === 'projects') {
      const items = this.projects.filter((p) => !q || p.name.toLowerCase().includes(q));
      wrap.append(...items.map((p) => this.cardShell(this.placeholder(p.name), p.name, `Saved ${editedAgo(p.modified).replace(/^Edited /, '')} · ${(p.size / 1024).toFixed(0)} KB`, () => this.hooks.openProject(p.name))));
      if (!items.length) { this.body.replaceChildren(this.empty('Projects saved in the app (Ctrl+S) show up here.')); return; }
    } else {
      const presets = [...(PREFS.docPresets ?? []).map((p) => ({ name: p.name, w: p.w, h: p.h, unit: p.unit as Unit, mine: true })), ...DOC_PRESETS.map((p) => ({ ...p, unit: 'px' as Unit, mine: false }))].filter((p) => !q || p.name.toLowerCase().includes(q));
      wrap.append(...presets.map((p) => {
        const k = 110 / Math.max(p.w, p.h);
        const pv = h('div', { class: 'hm-page' }); pv.style.width = `${Math.max(8, p.w * k)}px`; pv.style.height = `${Math.max(8, p.h * k)}px`;
        return this.cardShell(pv, p.name, `${p.w} × ${p.h} ${p.unit}${p.mine ? ' · yours' : ''}`, () => this.hooks.newDoc({ width: p.w, height: p.h, unit: p.unit }), 'newDoc');
      }));
    }
    this.body.replaceChildren(wrap);
  }

  private placeholder(name: string) { return h('div', { class: 'hm-ph' }, name.slice(0, 2).toUpperCase()); }
  private empty(text: string) {
    return h('div', { class: 'hm-empty' }, svgIcon(ICONS.home, 30), h('p', {}, text),
      h('div', { class: 'row' }, h('button', { class: 'btn primary small', onclick: () => this.hooks.newDialog() }, 'New design'), h('button', { class: 'btn small', onclick: () => this.hooks.openFile() }, 'Open file')));
  }

  /** A card: the picture on top, the app badge, name and a second line below. */
  private cardShell(pic: HTMLElement, name: string, sub: string, open: () => void, icon?: IconName) {
    const c = h('div', { class: 'hm-card', tabindex: '0', title: name },
      h('div', { class: 'hm-pic' }, pic),
      h('div', { class: 'hm-meta' }, h('span', { class: 'hm-badge' }, icon ? svgIcon(ICONS[icon], 12) : BRAND.badge), h('div', { class: 'hm-text' }, h('b', {}, name), h('span', {}, sub))));
    c.onclick = open;
    c.onkeydown = (e) => { if (e.key === 'Enter') open(); };
    return c;
  }
  private card(r: RecentDoc) {
    const pic = r.thumb ? h('img', { src: r.thumb, alt: '', draggable: 'false' }) : this.placeholder(r.name);
    const c = this.cardShell(pic, r.name, `${editedAgo(r.edited)}${PREFS.homeList ? ` · ${r.w} × ${r.h}` : ''}`, () => this.hooks.openRecent(r));
    if (r.path) c.title = `${r.name}\n${r.path}`;
    c.oncontextmenu = (e) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [
        { head: r.name },
        { label: 'Open', icon: 'folder', run: () => this.hooks.openRecent(r) },
        ...(r.path ? [{ label: r.path, disabled: true }] : []),
        null,
        { label: 'Remove from recents', icon: 'close', run: () => void removeRecent(r.id) },
      ]);
    };
    return c;
  }
}
