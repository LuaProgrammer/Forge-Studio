// The Library panel (after VectorForge's Libraries): layers and groups, animations, effects, easing curves, styles, colors and
// text styles, saved once and used in any composition. Items play on hover or with their small play button. Click one to use
// it on the selected layers, drag it onto the canvas to place it or drop it on a layer, right-click for the rest.
import { commit } from '../../core/history';
import { selectMany } from '../../core/layer-ops';
import { P } from '@forge/motion/core/model/project';
import { cx, h, mkCanvas, safeName } from '@forge/motion/core/util';
import { saveFile, openFiles } from '../../io/files';
import { addGroup, addItem, addLibrary, deleteLibrary, findItem, groupsOf, importLibraryText, libraries, libraryById, libraryFileText, loadLibraries, moveItem, onLibraries, onLibraryFull, ownLibraries, removeGroup, removeItem, renameGroup, renameItem, renameLibrary, reorderItem, writable, type LibItem, type LibKind, type Library } from '../../io/library';
import { cloneEase } from '@forge/motion/core/easing';
import { applyItem, placeGraphic } from '../../library/apply';
import { itemFrom } from '../../library/capture';
import { linkedCopies, syncCopies, unlinkCopies, updateFrom } from '../../library/links';
import { drawPreview, plays, previewReady } from '../../library/preview';
import { buildStarter } from '../../library/starter';
import { warmEffects } from '@forge/motion/render/glfx';
import { hitLayer } from '../../render/hit';
import { S, selLayers, topSelLayers } from '../../state/app-state';
import { Prefs, setPrefs } from '../../state/prefs';
import { View } from '../../view/viewport';
import { confirmBox, promptBox } from '../components/dialog';
import { dd } from '../components/dropdown-field';
import { Menu, type MenuEntry } from '../components/menu';
import { Slider } from '@forge/controls/slider';
import { textField } from '../components/text-field';
import { toast } from '../components/toast';
import { EaseUI, easeTargets } from '../easing/ease-panel';
import { icon } from '../icons';
import { cssVar } from '../theme';
import { UI } from '../ui';
import { DragCard, DropSlot, dragSession, placeAt } from '@forge/controls/dragflow';

const SECTIONS: { kind: LibKind; name: string }[] = [
  { kind: 'graphic', name: 'Graphics and VFX' }, { kind: 'anim', name: 'Animations' }, { kind: 'fx', name: 'Effects' }, { kind: 'ease', name: 'Easing curves' },
  { kind: 'style', name: 'Styles' }, { kind: 'color', name: 'Colors' }, { kind: 'text', name: 'Text styles' },
];
const MFLIB = { name: 'MotionForge library', ext: ['mflib'], mime: 'application/json' };
const HOW: Record<LibKind, string> = {
  graphic: 'Click to place it at the playhead · drag it onto the canvas (Alt: a linked copy)', anim: 'Click to add it to the selected layers from the playhead, or drop it on a layer', fx: 'Click to add it to the selected layers, or drop it on a layer',
  ease: 'Click to use it on the selected keyframes', style: 'Click to apply it to the selected layers, or drop it on a layer', color: 'Click to fill the selected layers (Shift: their stroke)', text: 'Click to apply it to the selected text',
};
const px = () => Math.min(2, devicePixelRatio || 1);

export const LibraryPanel = {
  el: null as any as HTMLElement, list: null as any as HTMLElement, query: '', tiles: new Map<string, { it: LibItem; c: HTMLCanvasElement; el: HTMLElement; btn: HTMLElement | null }>(),
  /** Still pictures already drawn (by item, version and size). */
  stills: new Map<string, HTMLCanvasElement>(), queue: [] as string[], drawing: false,
  playing: new Map<string, number>(), pinned: new Set<string>(), raf: 0,
  lib() { return libraryById(Prefs.library); },

  init(host: HTMLElement) {
    this.el = host; host.classList.add('lib-panel');
    this.list = h('div', { class: 'lib-list' });
    const ib = (ic: string, title: string, run: (b: HTMLElement) => void) => { const b = h('button', { class: 'ibtn', title, html: icon(ic, 14) }); b.onclick = () => run(b); return b; };
    this.pick = h('div', { class: 'lib-pick' });
    const view = ib('menu', 'Switch between pictures and a list', () => { setPrefs({ libraryList: !Prefs.libraryList }); this.fill(); });
    const search = textField({ placeholder: 'Search names and groups', title: 'Search this library' }); search.oninput = () => { this.query = search.value.trim().toLowerCase(); this.fill(); };
    const size = new Slider({ label: 'Size', get: () => Prefs.libraryThumb, set: (v, final) => { Prefs.libraryThumb = Math.round(v); this.size(); if (final) { setPrefs({}); this.fill(); } }, min: 48, max: 160, hardMax: 160, suffix: ' px', compact: true, def: 72, title: 'Size of the pictures' });
    this.sizeRow = size.el;
    host.replaceChildren(
      h('div', { class: 'lib-top' }, this.pick, view, ib('more', 'Library menu: new, groups, import, export', (b) => { const r = b.getBoundingClientRect(); this.libraryMenu(r.left, r.bottom + 2); })),
      h('div', { class: 'lib-find' }, search, size.el), this.list,
      h('div', { class: 'lib-foot' }, h('span', { class: 'unit' }, 'Save:'),
        ib('folder', 'Save the selected layers or groups, with their animation', () => this.save('graphic')), ib('mfAnimSave', 'Save the selected layer’s animation (keyframes and motion helpers)', () => this.save('anim')), ib('fx', 'Save the selected layer’s effects', () => this.save('fx')),
        ib('mfEaseCurve', 'Save the selected keyframe’s easing curve', () => this.save('ease')), ib('mfStyle', 'Save the selected layer’s fills and strokes as a style', () => this.save('style')), ib('drop', 'Save the selected layer’s color', () => this.save('color')), ib('text', 'Save the selected text’s text style', () => this.save('text'))));
    this.size(); this.dropFiles(host);
    onLibraries(() => { this.drawPick(); this.fill(); });
    onLibraryFull(() => toast('The library could not be saved: the app’s storage is full', 5000));
    void loadLibraries().then(() => this.sync());
    // The built-in set is made once the app is up and idle.
    const idle = (window as any).requestIdleCallback ?? ((f) => setTimeout(f, 300)); idle(() => { buildStarter(); warmEffects(); });
    this.drawPick(); this.fill();
  },
  pick: null as any, sizeRow: null as any,
  size() { this.el.style.setProperty('--lib-size', `${Prefs.libraryThumb}px`); },
  /** Linked copies in the composition that came to the front follow their items. */
  async sync() { const n = await syncCopies(); if (n) { commit('Update linked copies'); UI.refreshAll(); View.request(); } },
  drawPick() {
    const cur = this.lib();
    this.pick.replaceChildren(dd([...libraries().map((l) => [l.id, `${l.name} (${l.items.length})`]), ['-'], ['+new', 'New library…']], cur.id, (v) => { if (v === '+new') { this.drawPick(); void this.newLibrary(); return; } setPrefs({ library: v }); this.stopAll(); this.drawPick(); this.fill(); }, { title: 'Library', editable: false }));
  },
  async newLibrary() { const n = await promptBox('New library', 'Name', `Library ${ownLibraries().length + 1}`, { spell: true }); if (n) { const l = addLibrary(n.trim() || 'Library'); setPrefs({ library: l.id }); this.drawPick(); this.fill(); } },
  closed(key: string) { return Prefs.libraryClosed.includes(key); },
  fold(key: string) { const c = Prefs.libraryClosed; setPrefs({ libraryClosed: c.includes(key) ? c.filter((k) => k !== key) : [...c, key] }); this.fill(); },

  /** Redraw the sections: for each kind its loose items, then its groups. */
  fill() {
    if (!this.list) return;
    const l = this.lib(), asList = Prefs.libraryList, q = this.query, top = this.list.scrollTop;
    this.tiles.clear(); this.queue = []; this.sizeRow.hidden = asList;
    const used = new Map<string, number>(); for (const G of linkedCopies()) used.set(G.lib.id, (used.get(G.lib.id) || 0) + 1);
    const all = l.items.filter((it) => !q || it.name.toLowerCase().includes(q) || (it.group ?? '').toLowerCase().includes(q)), groups = groupsOf(l.id), out: HTMLElement[] = [], shown = new Set<string>();
    const box = (items: LibItem[]) => h('div', { class: (asList ? 'lib-rows' : 'lib-grid') }, items.map((it) => this.tile(it, asList, used.get(it.id) || 0)));
    for (const sec of SECTIONS) {
      const items = all.filter((it) => it.kind === sec.kind); if (!items.length && (sec.kind !== 'graphic' || q || l.builtin)) continue;
      const key = `${sec.kind}`, shut = !q && this.closed(key), head = h('button', { class: 'lib-sec' + (shut ? ' shut' : ''), 'data-kind': sec.kind, html: icon('chevronDown', 10) }); head.append(h('span', null, sec.name), h('span', { class: 'lib-n' }, String(items.length)));
      head.onclick = () => this.fold(key); out.push(head); if (shut) continue;
      const loose = items.filter((it) => !it.group); if (loose.length) out.push(box(loose));
      for (const g of groups) {
        const gi = items.filter((it) => it.group === g), here = gi.length > 0;
        // An empty group shows once, under Graphics, so it can be filled or removed.
        if (!here && (sec.kind !== 'graphic' || q || all.some((it) => it.group === g))) continue;
        shown.add(g); const gk = `${l.id}:${sec.kind}:${g}`, gshut = !q && this.closed(gk), gh = h('button', { class: 'lib-gh' + (gshut ? ' shut' : ''), 'data-group': g, html: icon('chevronDown', 10) + icon('folder', 13), title: l.builtin ? g : `${g}: right-click to rename or remove it, drop items here` });
        gh.append(h('span', { class: 'lib-gname' }, g), h('span', { class: 'lib-n' }, String(gi.length)));
        gh.onclick = () => this.fold(gk); if (!l.builtin) gh.oncontextmenu = (e) => { e.preventDefault(); this.groupMenu(g, e); };
        out.push(gh); if (!gshut) out.push(gi.length ? box(gi) : h('div', { class: 'unit lib-empty' }, 'Empty: drag items here.'));
      }
      if (!items.length && !groups.length) out.push(h('div', { class: 'unit lib-empty' }, 'Nothing saved yet. Select layers and use the buttons below, or right-click a layer › Save to library. The Starter library in the list above has animations, effects and VFX to begin with.'));
    }
    if (!out.length) out.push(h('div', { class: 'unit lib-empty' }, q ? 'Nothing matches.' : 'Empty.'));
    this.list.replaceChildren(...out); this.list.scrollTop = top;
    for (const id of [...this.playing.keys()]) if (!this.tiles.has(id)) { this.playing.delete(id); this.pinned.delete(id); }
    this.watch();
  },
  tile(it: LibItem, asList: boolean, n: number) {
    const s = asList ? 40 : Prefs.libraryThumb, c = mkCanvas(s * px(), s * px()), thumb = h('span', { class: 'lib-thumb' }, c);
    const can = ['graphic', 'anim', 'fx', 'ease'].includes(it.kind), btn = can ? h('span', { class: 'lib-play' + (this.pinned.has(it.id) ? ' on' : ''), role: 'button', title: 'Play the preview (click again to stop)', html: icon(this.pinned.has(it.id) ? 'pause' : 'play', 10) }) : null;
    if (btn) { thumb.append(btn); btn.onpointerdown = (e) => e.stopPropagation(); btn.onclick = (e) => { e.stopPropagation(); this.pin(it.id); }; }
    if (n) thumb.append(h('span', { class: 'lib-used', title: `${n} linked cop${n === 1 ? 'y' : 'ies'} in this composition` }, String(n)));
    const el = h('div', { class: 'lib-item', 'data-id': it.id, title: `${it.name}${it.note ? `\n${it.note}` : ''}\n${HOW[it.kind]}` }, thumb, h('span', { class: 'lib-name' }, it.name));
    el.onpointerenter = () => { if (Prefs.libraryHover && can && !this.pinned.has(it.id)) this.play(it.id); };
    el.onpointerleave = () => { if (!this.pinned.has(it.id)) this.stop(it.id); };
    el.oncontextmenu = (e) => { e.preventDefault(); this.itemMenu(it, e); };
    this.drag(el, it);
    this.tiles.set(it.id, { it, c, el, btn }); return el;
  },

  /* ---------- pictures ---------- */
  seen: null as IntersectionObserver | null,
  /** Draw the still pictures of the tiles in view, a few at a time, so opening the panel never waits for them. */
  watch() {
    this.seen?.disconnect();
    this.seen = new IntersectionObserver((es) => { for (const e of es) { const id = (e.target as HTMLElement).dataset.id!; if (e.isIntersecting && !this.queue.includes(id)) this.queue.push(id); } this.work(); }, { root: this.list, rootMargin: '120px' });
    for (const t of this.tiles.values()) this.seen.observe(t.el);
  },
  still(it: LibItem, c: HTMLCanvasElement) {
    const key = `${it.id}:${it.ver ?? 1}:${c.width}`; let pic = this.stills.get(key);
    if (!pic) { const made = mkCanvas(c.width, c.height); if (!drawPreview(made, it, null, cssVar('text'), cssVar('accent'))) return false; pic = made; if (this.stills.size > 600) this.stills.clear(); this.stills.set(key, pic); }
    const x = cx(c); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); x.drawImage(pic, 0, 0); return true;
  },
  work() {
    if (this.drawing) return; this.drawing = true;
    const step = () => {
      const until = performance.now() + 7;
      while (this.queue.length && performance.now() < until) {
        const t = this.tiles.get(this.queue.shift()!); if (!t || this.playing.has(t.it.id)) continue;
        try { if (!this.still(t.it, t.c)) void previewReady(t.it).then(() => { const now = this.tiles.get(t.it.id); if (now) this.still(now.it, now.c); }); } catch (e) { console.warn('Library picture failed', t.it.name, e); }
      }
      if (this.queue.length) requestAnimationFrame(step); else this.drawing = false;
    };
    requestAnimationFrame(step);
  },
  play(id: string) { const t = this.tiles.get(id); if (!t || this.playing.has(id) || !plays(t.it)) return; this.playing.set(id, performance.now()); if (!this.raf) this.tick(); },
  stop(id: string) { if (!this.playing.delete(id)) return; const t = this.tiles.get(id); if (t) this.still(t.it, t.c); },
  stopAll() { for (const id of [...this.playing.keys()]) this.stop(id); this.pinned.clear(); },
  pin(id: string) { const on = !this.pinned.has(id), t = this.tiles.get(id); if (on) { this.pinned.add(id); this.play(id); } else { this.pinned.delete(id); if (!t?.el.matches(':hover') || !Prefs.libraryHover) this.stop(id); } if (t?.btn) { t.btn.innerHTML = icon(on ? 'pause' : 'play', 10); t.btn.classList.toggle('on', on); } },
  /** One loop for everything that plays; it ends by itself when nothing does, or when the panel is closed. */
  tick() {
    this.raf = requestAnimationFrame(() => {
      this.raf = 0; if (!this.playing.size) return; if (!this.el.isConnected || !this.el.offsetParent) { this.stopAll(); return; }
      const now = performance.now(), ink = cssVar('text'), accent = cssVar('accent');
      for (const [id, t0] of this.playing) { const t = this.tiles.get(id); if (t) try { drawPreview(t.c, t.it, (now - t0) / 1000, ink, accent); } catch { this.playing.delete(id); } }
      this.tick();
    });
  },

  /* ---------- saving ---------- */
  save(kind: LibKind) {
    let made: ReturnType<typeof itemFrom>;
    if (kind === 'ease') { const k = easeTargets()[0]; made = k ? { name: 'My curve', kind, ease: cloneEase(k.e) } : 'Select a keyframe with another one after it'; } else made = itemFrom(kind, topSelLayers());
    if (typeof made === 'string') { toast(made); return; }
    const l = writable(Prefs.library), it = addItem(l.id, made); if (Prefs.library !== l.id) setPrefs({ library: l.id });
    this.drawPick(); this.reveal(it.id); toast(`“${it.name}” saved to ${l.name}`);
  },
  reveal(id: string) {
    const f = findItem(id); if (!f) return; this.query = ''; const s = this.el.querySelector('.lib-find input') as HTMLInputElement; if (s) s.value = '';
    Prefs.libraryClosed = Prefs.libraryClosed.filter((k) => k !== f.item.kind && !k.endsWith(`:${f.item.group}`)); setPrefs({ library: f.lib.id }); this.drawPick(); this.fill();
    const t = this.tiles.get(id); t?.el.scrollIntoView({ block: 'nearest' }); t?.el.classList.add('flash'); setTimeout(() => t?.el.classList.remove('flash'), 1200);
  },
  /* ---------- using ---------- */
  async use(it: LibItem, o: { at?: [number, number]; linked?: boolean; layer?: any; stroke?: boolean } = {}) {
    if (S.mode !== 'animate') return toast('Go to Animate to use the library');
    if (it.kind === 'ease') { if (!easeTargets().length) return toast('Select keyframes first'); EaseUI.set(cloneEase(it.ease), true); EaseUI.refresh(); return; }
    if (it.kind === 'graphic') {
      const p = P, G = await placeGraphic(it, o); if (P !== p) return;
      selectMany([G.id], false); commit(`Place ${it.name}`); UI.refreshAll(); View.request(); if (o.linked) this.fill();
      return;
    }
    const Ls = o.layer ? [o.layer] : it.kind === 'anim' ? topSelLayers() : selLayers(), ok = Ls.filter((l) => !l.locked && applyItem(l, it, { stroke: o.stroke }));
    if (!ok.length) return toast(!Ls.length ? 'Select a layer first, or drop it on one' : it.kind === 'text' || it.anim?.textAnim ? 'This one is for text layers' : 'It doesn’t suit the selected layer');
    for (const l of ok) l.open = true;
    commit(it.name); UI.refreshAll(); View.request();
    toast(it.kind === 'anim' ? `${it.name}: starts at the playhead — Space to play` : `${it.name} applied`);
  },
  /** Drag an item: onto the canvas, or inside the panel to arrange it. A press without moving is a click. */
  drag(el: HTMLElement, it: LibItem) {
    el.onpointerdown = (e) => {
      if (e.button !== 0) return;
      const builtin = !!this.lib().builtin, slot = new DropSlot(), home = el.parentElement, graphic = it.kind === 'graphic';
      let card: DragCard | null = null, lit: HTMLElement | null = null, to: { before: string | null; group: string | null } | null = null;
      const light = (m: HTMLElement | null) => { if (m === lit) return; lit?.classList.remove('drop'); m?.classList.add('drop'); lit = m; };
      const onCanvas = (x: number, y: number) => document.elementFromPoint(x, y) === View.c;
      const tidy = () => { light(null); document.body.classList.remove('lib-dragging'); };
      dragSession(e, {
        scroll: () => [this.list, this.list.closest('.dock-body')],
        click: (ev) => { void this.use(it, { linked: graphic && ev.altKey, stroke: ev.shiftKey }); },
        start: (ev) => {
          const c = mkCanvas(96, 96); this.still(it, c);
          card = new DragCard({ title: it.name, picture: c }, ev.clientX, ev.clientY);
          document.body.classList.add('lib-dragging');
          // A library that came with the app keeps its order: the item stays where it is.
          if (!builtin) slot.take([el], { height: el.offsetHeight });
        },
        move: (x, y, ev) => {
          card!.move(x, y);
          let hint = '';
          if (onCanvas(x, y)) { const L = graphic || it.kind === 'ease' ? null : hitLayer(View.evt(ev).c, S.t, View.hitCtx); hint = graphic ? (ev.altKey ? 'Place a linked copy' : 'Place (Alt: linked)') : it.kind === 'ease' ? '' : L ? `On “${L.name}”` : 'Drop on a layer'; }
          card!.say(hint);
          if (builtin || (to && slot.has(x, y))) return;
          light(null); to = null;
          const t = document.elementFromPoint(x, y) as HTMLElement | null;
          if (!t || !this.list.contains(t)) { slot.close(); return; }
          const gh = t.closest<HTMLElement>('.lib-gh'), sec = t.closest<HTMLElement>('.lib-sec');
          if (gh || (sec && sec.dataset.kind === it.kind)) { to = { before: null, group: gh ? gh.dataset.group! : null }; light(gh ?? sec); slot.close(); card!.say(gh ? `Into ${gh.dataset.group}` : 'Out of its group'); return; }
          const box = t.closest<HTMLElement>('.lib-grid, .lib-rows') ?? home, kinds = (q: HTMLElement) => this.tiles.get(q.dataset.id!)?.it;
          const all = box ? [...box.querySelectorAll<HTMLElement>(':scope > .lib-item')].filter((q) => kinds(q)?.kind === it.kind) : [];
          if (!box || !all.length) { slot.close(); return; }
          const rest = all.filter((q) => q !== el), next = rest[placeAt(rest, x, y, box.classList.contains('lib-rows') ? 'y' : 'grid')] ?? null;
          to = { before: next?.dataset.id ?? null, group: kinds(rest[0] ?? el)?.group ?? null };
          const ref = next ?? rest[rest.length - 1]?.nextElementSibling ?? null;
          slot.put(box, ref === slot.el ? slot.el.nextElementSibling : ref, { height: (rest[0] ?? el).offsetHeight || undefined });
        },
        drop: (ev) => {
          tidy();
          card!.remove(to && slot.open ? slot.el : null);
          if (to) { const t = to; slot.finish(() => reorderItem(this.lib().id, it.id, t.before, t.before ? undefined : t.group)); return; }
          slot.cancel();
          if (!onCanvas(ev.clientX, ev.clientY)) return;
          const c = View.evt(ev).c;
          if (graphic) void this.use(it, { at: c, linked: ev.altKey });
          else if (it.kind !== 'ease') { const L = hitLayer(c, S.t, View.hitCtx); if (L) void this.use(it, { layer: L, stroke: ev.shiftKey }); else toast('Drop it on a layer'); }
        },
        cancel: () => { tidy(); card!.remove(); slot.cancel(); },
      });
    };
  },
  /* ---------- menus ---------- */
  itemMenu(it: LibItem, e: MouseEvent) {
    const l = this.lib(), others = ownLibraries().filter((x) => x.id !== l.id), g = it.kind === 'graphic', copies = g ? linkedCopies(it.id) : [], groups = groupsOf(l.id), tops = topSelLayers();
    const ask = async (title: string, label: string, v: string, run: (n: string) => void) => { const n = await promptBox(title, label, v, { spell: true }); if (n?.trim()) run(n.trim()); };
    const items: MenuEntry[] = [{ header: it.name }];
    if (g) items.push({ label: 'Place', run: () => void this.use(it) }, { label: 'Place linked copy', icon: 'link', run: () => void this.use(it, { linked: true }) });
    else if (it.kind === 'color') items.push({ label: 'Fill the selected layers', run: () => void this.use(it) }, { label: 'Stroke the selected layers', run: () => void this.use(it, { stroke: true }) });
    else items.push({ label: it.kind === 'ease' ? 'Use on the selected keyframes' : 'Apply to the selected layers', run: () => void this.use(it) });
    if (g && !l.builtin) items.push({ label: 'Update from the selection', enabled: () => tops.length > 0, run: () => void this.update(l.id, it) });
    if (g) items.push({ label: `Select linked copies (${copies.length})`, enabled: () => copies.length > 0, run: () => selectMany(copies.map((c) => c.id), false) });
    items.push('-');
    if (!l.builtin) {
      items.push({ label: 'Rename…', run: () => void ask('Rename', 'Name', it.name, (n) => renameItem(l.id, it.id, n)) },
        { label: 'Move to group', sub: [...groups.map((x) => ({ label: x, checked: () => it.group === x, run: () => reorderItem(l.id, it.id, null, x) })), ...(groups.length ? ['-'] : []), { label: 'New group…', run: () => void ask('New group', 'Name', `Group ${groups.length + 1}`, (n) => { addGroup(l.id, n); reorderItem(l.id, it.id, null, n); }) }, ...(it.group ? [{ label: 'No group', run: () => reorderItem(l.id, it.id, null, null) }] : [])] as MenuEntry[] });
    }
    if (l.builtin || others.length) items.push({ label: l.builtin ? 'Copy to my library' : 'Move to library', ...(others.length > 1 || !l.builtin ? { sub: others.map((x) => ({ label: x.name, run: () => moveItem(l.id, it.id, x.id) })) } : { run: () => { moveItem(l.id, it.id, others[0].id); toast(`Copied to ${others[0].name}`); } }) });
    if (!l.builtin) items.push('-', { label: copies.length ? `Delete (its ${copies.length} linked copies stay, unlinked)` : 'Delete', run: () => { if (copies.length) { unlinkCopies(copies); commit('Unlink copies'); UI.refreshAll(); } removeItem(l.id, it.id); } });
    Menu.build(items, e.clientX, e.clientY);
  },
  /** Make an item what the selection is now; every linked copy follows. */
  async update(libId: string, it: LibItem) {
    const next = updateFrom(libId, it, topSelLayers()); if (!next) return;
    const n = await syncCopies(); commit(`Update ${it.name}`); UI.refreshAll(); View.request();
    toast(`“${it.name}” updated${n ? ` · ${n} linked cop${n === 1 ? 'y' : 'ies'} followed` : ''}`);
  },
  groupMenu(g: string, e: MouseEvent) {
    const l = this.lib();
    Menu.build([{ header: g }, { label: 'Rename group…', run: () => void promptBox('Rename group', 'Name', g, { spell: true }).then((n) => { if (n?.trim() && n.trim() !== g) renameGroup(l.id, g, n.trim()); }) }, '-', { label: 'Remove group (keep its items)', run: () => removeGroup(l.id, g) }], e.clientX, e.clientY);
  },
  libraryMenu(x: number, y: number) {
    const l = this.lib();
    const ask = async (title: string, v: string, run: (n: string) => void) => { const n = await promptBox(title, 'Name', v, { spell: true }); if (n?.trim()) run(n.trim()); };
    Menu.build([{ header: l.name }, { label: 'New group…', enabled: () => !l.builtin, run: () => void ask('New group', `Group ${groupsOf(l.id).length + 1}`, (n) => addGroup(l.id, n)) }, '-',
      { label: 'Export library (.mflib)…', run: () => void saveFile('Export library', safeName(l.name) + '.mflib', new Blob([libraryFileText(l.id)], { type: 'application/json' }), MFLIB).then((n) => n && toast(`Saved ${n}`)) },
      { label: 'Import library…', run: () => void openFiles('Import a library', MFLIB, true).then((fs) => this.importFiles(fs)) }, '-',
      { label: 'New library…', run: () => void this.newLibrary() }, { label: 'Rename library…', enabled: () => !l.builtin, run: () => void ask('Rename library', l.name, (n) => renameLibrary(l.id, n)) },
      { label: 'Delete library', enabled: () => !l.builtin && ownLibraries().length > 1, run: () => void confirmBox('Delete library', `Delete “${l.name}” and its ${l.items.length} items? This cannot be undone.`, 'Delete').then((ok) => { if (ok) { deleteLibrary(l.id); setPrefs({ library: ownLibraries()[0].id }); this.drawPick(); this.fill(); } }) }, '-',
      { label: 'Play previews on hover', checked: () => Prefs.libraryHover, run: () => setPrefs({ libraryHover: !Prefs.libraryHover }) }], x, y);
  },
  async importFiles(files: File[]) { for (const f of files) try { const l: Library = importLibraryText(await f.text()); setPrefs({ library: l.id }); this.drawPick(); this.fill(); toast(`Imported “${l.name}” (${l.items.length} items)`); } catch { toast(`${f.name} is not a library file`); } },
  dropFiles(host: HTMLElement) {
    host.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); } });
    host.addEventListener('drop', (e) => { const fs = [...(e.dataTransfer?.files || [])].filter((f) => /\.mflib$/i.test(f.name)); if (fs.length) { e.preventDefault(); e.stopPropagation(); document.getElementById('dropzone')!.style.display = 'none'; void this.importFiles(fs); } });
  },
};

/** Layer › Save to library (menus, canvas and timeline). */
export const SAVE_MENU = { label: 'Save to library', sub: ['lib.graphic', 'lib.anim', 'lib.fx', 'lib.style', 'lib.color', 'lib.text'] };
