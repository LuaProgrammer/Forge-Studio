// The start screen of every app (SurfacePaint's): pages down the left with the app's name above them, and on the right what
// to start from, as cards: a heading with the page's buttons and a search over everything on the page, tabs if the page has
// them, "carry on" as a wide card, then cards in titled groups, as pictures or as a list, in a size the user picks. An app
// supplies the pages (what is on them, what opens) and where the few settings are kept. Styles: startscreen.css.
import { h } from './dom';
import { icon } from './host';

export interface StartAction { label: string; icon?: string; title: string; run(): void; primary?: boolean }
export interface StartPage {
  id: string; name: string; desc: string; icon: string;
  /** Tabs under the heading. The first one shows when the page opens. */
  tabs?: { id: string; name: string; icon?: string }[];
  /** Buttons at the top right. */
  actions?(tab: string): StartAction[];
  /** What is on the page (a promise: "Loading…" until it is there). */
  body(tab: string): Content | Promise<Content>;
  /** The page is one thing that fills the room and scrolls by itself (a form): no search, no card size. */
  full?(tab: string): boolean;
}
type Content = (Node | null | undefined | false | '')[];
export interface StartCard {
  name: string; sub?: string; title: string;
  /** A picture's address; null: the icon; a function: drawn when the card is there (slow ones). */
  img?: string | null | (() => string | null | undefined);
  icon?: string;
  /** Shown at the end of the row in a list, and searched. */
  path?: string;
  /** A word on the picture ("Open"). */
  badge?: string;
  cls?: string;
  /** Show all of the picture, on the board transparent pictures get. */
  whole?: boolean;
  /** Two lines for `sub`. */
  long?: boolean;
  open(): void;
  menu?(x: number, y: number): void;
  /** Delete on the keyboard. */
  forget?(): void;
}
/** A file or project opened before. */
export interface StartRecent extends StartCard { key: string; /** When it last changed, ms. */ time: number; missing?: boolean }
export interface StartOptions {
  name: string; logo: Node;
  pages: StartPage[];
  /** Page, grid or list, and card size, kept by the app. */
  memory: { get(): unknown; set(v: StartMemory): void };
  /** The page to open on until one was picked (default: the first). */
  first?(): string;
  /** Recents kept on top, by key. */
  pins?: { get(): string[]; set(v: string[]): void };
  /** The "Show at start" box. */
  atStart?: { get(): boolean; set(on: boolean): void; title: string };
  /** May the start screen take keys now? (Nothing over it, it is what the window shows.) */
  keys(): boolean;
  /** Files dropped on it (leave out: drops go on to the app). Returns whether it took them. */
  drop?(files: File[]): boolean;
}
interface StartMemory { size: number; view: 'grid' | 'list'; ws: string }
const MIN = 100, MAX = 260;

/** Today, This week, Earlier. */
function when(t: number) { const day = new Date(); day.setHours(0, 0, 0, 0); return t >= day.getTime() ? 'Today' : Date.now() - t < 7 * 864e5 ? 'This week' : 'Earlier'; }

export class StartScreen {
  readonly el = h('div', { class: 'fst', role: 'region', 'aria-label': 'Start' });
  private mem: StartMemory;
  private tab = '';
  private query = '';
  private pins: Set<string>;
  private turn = 0;

  constructor(private o: StartOptions) {
    const was = (o.memory.get() ?? {}) as Partial<StartMemory>;
    this.mem = { size: Math.min(MAX, Math.max(MIN, Number(was.size) || 130)), view: was.view === 'list' ? 'list' : 'grid', ws: o.pages.some((p) => p.id === was.ws) ? was.ws! : o.pages[0].id };
    this.pins = new Set(o.pins?.get() ?? []);
    this.tab = this.page.tabs?.[0]?.id ?? '';
    this.listenDrops();
    document.addEventListener('keydown', (e) => this.key(e), true);
  }

  get page(): StartPage { return this.o.pages.find((p) => p.id === this.mem.ws) ?? this.o.pages[0]; }
  get tabId() { return this.tab; }
  /** The start screen comes up: everything drawn fresh. */
  open() {
    const ws = (this.o.memory.get() as Partial<StartMemory> | null)?.ws ?? this.o.first?.();
    if (ws && ws !== this.mem.ws && this.o.pages.some((p) => p.id === ws)) { this.mem.ws = ws; this.tab = this.page.tabs?.[0]?.id ?? ''; }
    this.draw();
  }
  /** Show a page (its first tab, or `tab`). */
  go(page: string, tab?: string) {
    if (this.o.pages.some((p) => p.id === page)) this.mem.ws = page;
    this.tab = tab ?? this.page.tabs?.[0]?.id ?? '';
    this.keep(); this.draw();
  }
  private keep() { this.o.memory.set({ ...this.mem }); }

  // ───────────── what pages are made of ─────────────
  card(c: StartCard): HTMLElement {
    const pic = h('span', { class: `fst-pic${c.whole ? ' whole' : ''}` });
    const none = () => { pic.classList.add('none'); pic.replaceChildren(icon(c.icon ?? 'file', 26), ...(badge ? [badge] : [])); };
    const badge = c.badge ? h('span', { class: 'fst-badge' }, c.badge) : null;
    const put = (src: string | null | undefined, late = false) => {
      if (!src) { none(); return; }
      const im = h('img', { src, alt: '', loading: 'lazy', draggable: 'false' });
      if (!late) im.addEventListener('error', none); // (one drawn on demand may not be there yet: the app puts it in)
      pic.prepend(im);
    };
    if (badge) pic.append(badge);
    if (typeof c.img === 'function') { const draw = c.img; requestAnimationFrame(() => { try { put(draw(), true); } catch { none(); } }); } else put(c.img);
    const b = h('button', { class: `fst-card ${c.cls ?? ''}${c.long ? ' long' : ''}`.trim(), type: 'button', title: c.title, 'data-q': `${c.name} ${c.sub ?? ''} ${c.path ?? ''}`.toLowerCase() },
      pic, h('span', { class: 'fst-n' }, c.name), h('span', { class: 'fst-s' }, c.sub ?? ''), h('span', { class: 'fst-p' }, c.path ? `\u200e${c.path}\u200e` : ''));
    b.onclick = () => c.open();
    if (c.path) b.dataset.path = c.path;
    if (c.menu) b.addEventListener('contextmenu', (e) => { e.preventDefault(); c.menu!(e.clientX, e.clientY); });
    if (c.forget) this.forgets.set(b, c.forget);
    return b;
  }
  private forgets = new WeakMap<Element, () => void>();
  cards(list: (StartCard | HTMLElement)[]): HTMLElement {
    const g = h('div', { class: `fst-grid${this.mem.view === 'list' ? ' list' : ''}` }, ...list.map((c) => (c instanceof HTMLElement ? c : this.card(c))));
    g.style.setProperty('--ss', `${this.mem.size}px`);
    return g;
  }
  heading(text: string, n?: number): HTMLElement { return h('div', { class: 'fst-sec' }, h('span', {}, text), n === undefined ? null : h('span', { class: 'fst-count' }, String(n))); }
  /** A titled group of cards; nothing when there are none. */
  group(text: string, list: (StartCard | HTMLElement)[], count = true): HTMLElement[] { return list.length ? [this.heading(text, count ? list.length : undefined), this.cards(list)] : []; }
  /** The wide card at the top: carry on with what you had. */
  banner(o: { img?: string | null; icon?: string; kicker: string; name: string; sub: string; open(): void }): HTMLElement {
    const pic = h('span', { class: 'fstb-pic' }), none = () => pic.replaceChildren(icon(o.icon ?? 'file', 30));
    if (o.img) { const im = h('img', { src: o.img, alt: '', draggable: 'false' }); im.addEventListener('error', none); pic.append(im); } else none();
    const b = h('button', { class: 'fst-banner', type: 'button', title: `Open ${o.name}`, 'data-q': o.name.toLowerCase() }, pic,
      h('span', { class: 'fstb-t' }, h('span', { class: 'fstb-k' }, o.kicker), h('b', {}, o.name), h('span', {}, o.sub)), h('span', { class: 'fstb-go' }, icon('history', 14), h('span', {}, 'Continue')));
    b.onclick = () => o.open();
    return b;
  }
  /** What a page says when there is nothing on it. */
  empty(o: { icon: string; title: string; text: string; action?: StartAction }): HTMLElement {
    return h('div', { class: 'fst-empty' }, h('span', { class: 'fst-emi' }, icon(o.icon, 28)), h('b', {}, o.title), h('span', {}, o.text), o.action ? this.button(o.action, true) : null);
  }
  button(a: StartAction, small = false): HTMLButtonElement {
    const b = h('button', { class: `fst-btn${a.primary ? ' primary' : ''}${small ? ' small' : ''}`, type: 'button', title: a.title }, a.icon ? icon(a.icon, 13) : null, h('span', {}, a.label));
    b.onclick = () => a.run();
    return b;
  }
  pinned(key: string) { return this.pins.has(key); }
  togglePin(key: string) { if (this.pins.has(key)) this.pins.delete(key); else this.pins.add(key); this.o.pins?.set([...this.pins]); this.draw(); }
  /** Files opened before, in groups: Pinned, Today, This week, Earlier; then the ones that are gone. */
  recents(list: StartRecent[]): HTMLElement[] {
    const there = list.filter((r) => !r.missing), rest = there.filter((r) => !this.pinned(r.key));
    const card = (r: StartRecent) => this.card({ ...r, cls: `${r.cls ?? ''} ${r.missing ? 'missing' : this.pinned(r.key) ? 'pinned' : ''}`.trim() });
    return [...this.group('Pinned', there.filter((r) => this.pinned(r.key)).map(card)), ...['Today', 'This week', 'Earlier'].flatMap((g) => this.group(g, rest.filter((r) => when(r.time) === g).map(card))),
      ...this.group('Missing', list.filter((r) => r.missing).map(card))];
  }

  // ───────────── drawing ─────────────
  draw() {
    const page = this.page, tab = this.tab, turn = ++this.turn, full = !!page.full?.(tab), old = this.el.querySelector('.fst-body'), top = old?.scrollTop ?? 0, same = old?.getAttribute('data-at') === `${page.id}/${tab}`;
    const body = h('div', { class: `fst-body${full ? ' full' : ''}`, 'data-at': `${page.id}/${tab}` });
    const main = h('main', { class: 'fst-main' }, this.top(page, full), page.tabs ? this.tabs(page) : null, body, full ? null : h('div', { class: 'fst-foot' }, this.look()));
    this.el.classList.toggle('wide', full);
    this.el.replaceChildren(this.side(), main);
    const fill = (c: Content) => { if (turn !== this.turn) return; body.replaceChildren(...c.filter((x): x is Node => !!x)); this.find(); if (same) body.scrollTop = top; };
    let c: Content | Promise<Content>;
    try { c = page.body(tab); } catch (e) { console.error(e); c = []; }
    if (Array.isArray(c)) fill(c);
    else { body.append(h('div', { class: 'fst-wait' }, 'Loading…')); c.then(fill, (e) => { console.error(e); fill([]); }); }
  }
  private side() {
    const nav = h('nav', { class: 'fst-nav', 'aria-label': 'Pages' }, ...this.o.pages.map((p) => {
      const b = h('button', { class: `fst-navb${p === this.page ? ' on' : ''}`, type: 'button', 'aria-pressed': String(p === this.page), title: p.desc, 'data-page': p.id }, h('span', { class: 'fst-navi' }, icon(p.icon, 18)), h('span', { class: 'fst-navt' }, h('b', {}, p.name), h('span', {}, p.desc)));
      b.onclick = () => this.go(p.id);
      return b;
    }));
    const at = this.o.atStart;
    let show: HTMLElement | null = null;
    if (at) {
      const box = h('input', { type: 'checkbox', checked: at.get() });
      box.onchange = () => at.set(box.checked);
      show = h('label', { class: 'fst-show', title: at.title }, box, h('span', {}, 'Show at start'));
    }
    return h('aside', { class: 'fst-side' }, h('div', { class: 'fst-brand' }, h('span', { class: 'fst-logo' }, this.o.logo), h('span', {}, this.o.name)), nav, h('div', { class: 'fst-gap' }), show);
  }
  private top(page: StartPage, full: boolean) {
    const acts = (page.actions?.(this.tab) ?? []).map((a) => this.button(a));
    let find: HTMLElement | null = null;
    if (full) this.query = '';
    else {
      const box = h('input', { type: 'search', placeholder: 'Search', value: this.query, 'aria-label': 'Search what is on this page', title: 'Search what is on this page (/)', spellcheck: 'false' });
      box.oninput = () => { this.query = box.value; this.find(); };
      box.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { this.query = box.value = ''; this.find(); }
        if (e.key === 'ArrowDown') { e.preventDefault(); this.shown()[0]?.focus(); }
      };
      find = h('label', { class: 'fst-find' }, icon('search', 13), box);
    }
    return h('header', { class: 'fst-top' }, h('div', { class: 'fst-title' }, h('span', { class: 'fst-ti' }, icon(page.icon, 20)), h('div', {}, h('h2', {}, page.name), h('p', {}, page.desc))), find, acts.length ? h('div', { class: 'fst-acts' }, acts) : null);
  }
  private tabs(page: StartPage) {
    return h('div', { class: 'fst-tabs', role: 'group' }, ...page.tabs!.map((t) => {
      const b = h('button', { class: 'fst-tab', type: 'button', 'aria-pressed': String(t.id === this.tab), title: t.name, 'data-tab': t.id }, t.icon ? icon(t.icon, 14) : null, h('span', {}, t.name));
      b.onclick = () => { this.tab = t.id; this.draw(); };
      return b;
    }));
  }
  /** Pictures or a list, and how big the pictures are. */
  private look() {
    const view = (['grid', 'list'] as const).map((v) => {
      const b = h('button', { class: `fst-ib${this.mem.view === v ? ' on' : ''}`, type: 'button', title: v === 'grid' ? 'Show as pictures' : 'Show as a list', 'aria-pressed': String(this.mem.view === v) }, icon(v === 'grid' ? 'cards' : 'rows', 14));
      b.onclick = () => { this.mem.view = v; this.keep(); this.draw(); };
      return b;
    });
    const size = h('input', { type: 'range', min: String(MIN), max: String(MAX), class: 'fst-size', 'aria-label': 'Picture size', title: 'Picture size' });
    size.value = String(this.mem.size);
    const fill = () => size.style.setProperty('--p', `${((this.mem.size - MIN) / (MAX - MIN)) * 100}%`);
    size.oninput = () => { this.mem.size = +size.value; fill(); this.el.querySelectorAll<HTMLElement>('.fst-grid').forEach((g) => g.style.setProperty('--ss', `${this.mem.size}px`)); this.keep(); };
    size.onkeydown = (e) => e.stopPropagation();
    fill();
    return h('div', { class: 'fst-view' }, ...view, icon('tilesS', 12), size, icon('tilesL', 14));
  }

  // ───────────── search, keys, drops ─────────────
  private shown() { return [...this.el.querySelectorAll<HTMLElement>('.fst-banner, .fst-card')].filter((c) => !c.hidden && c.offsetParent); }
  private find() {
    const words = this.query.trim().toLowerCase().split(/\s+/).filter(Boolean), body = this.el.querySelector('.fst-body');
    let any = false;
    this.el.querySelectorAll<HTMLElement>('.fst-card, .fst-banner').forEach((c) => { const t = c.dataset.q ?? ''; c.hidden = !words.every((w) => t.includes(w)); any ||= !c.hidden; });
    this.el.querySelectorAll<HTMLElement>('.fst-grid').forEach((g) => { g.hidden = !g.querySelector('.fst-card:not([hidden])'); const s = g.previousElementSibling as HTMLElement | null; if (s?.classList.contains('fst-sec')) s.hidden = g.hidden; });
    body?.querySelector('.fst-nofind')?.remove();
    if (words.length && !any) { const none = this.empty({ icon: 'search', title: 'Nothing matches', text: 'Try another word, or another page on the left.' }); none.classList.add('fst-nofind'); body?.append(none); }
  }
  /** Arrows go between cards, Enter opens, Delete takes a file off the list, / searches, 1…9 switch pages. */
  private key(e: KeyboardEvent) {
    if (!this.el.isConnected || !this.el.offsetParent || e.ctrlKey || e.metaKey || e.altKey || !this.o.keys()) return;
    if ((e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')) return;
    const take = () => { e.preventDefault(); e.stopPropagation(); };
    const page = /^[1-9]$/.test(e.key) ? this.o.pages[+e.key - 1] : undefined;
    if (page) { take(); this.go(page.id); return; }
    if (e.key === '/') { const box = this.el.querySelector<HTMLElement>('.fst-find input'); if (box) { take(); box.focus(); } return; }
    const all = this.shown(), at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Delete' && at >= 0) { const f = this.forgets.get(all[at]); if (f) { take(); f(); } return; }
    const by = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 } as Record<string, number>)[e.key], flat = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
    if (!by || !all.length || (at < 0 && this.page.full?.(this.tab))) return;
    take();
    let to: HTMLElement | undefined;
    if (at < 0) to = all[0];
    else if (flat) to = all[at + by];
    else {
      // The nearest row above or below, and in it the card closest to this one.
      const from = all[at].getBoundingClientRect(), x = from.left + from.width / 2;
      const rest = all.map((c) => ({ c, r: c.getBoundingClientRect() })).filter(({ r }) => (by > 0 ? r.top >= from.bottom - 4 : r.bottom <= from.top + 4));
      const row = Math.min(...rest.map(({ r }) => (by > 0 ? r.top : -r.top))), off = (r: DOMRect) => Math.max(r.left - x, x - r.right, 0);
      to = rest.filter(({ r }) => Math.abs((by > 0 ? r.top : -r.top) - row) < 8).sort((a, b) => off(a.r) - off(b.r))[0]?.c;
    }
    to?.focus(); to?.scrollIntoView({ block: 'nearest' });
  }
  private listenDrops() {
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    let n = 0;
    const off = () => { n = 0; this.el.classList.remove('drop-on'); };
    this.el.addEventListener('dragenter', (e) => { if (files(e)) { n++; this.el.classList.add('drop-on'); } });
    this.el.addEventListener('dragleave', () => { if (--n <= 0) off(); });
    this.el.addEventListener('dragover', (e) => { if (files(e)) e.preventDefault(); });
    this.el.addEventListener('drop', (e) => { off(); const list = [...(e.dataTransfer?.files ?? [])]; if (list.length && this.o.drop?.(list)) { e.preventDefault(); e.stopPropagation(); } });
  }
}
