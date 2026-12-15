// File › Snapshots… (SurfacePaint-style): save the current state with a thumbnail, go back to any of them (one undo
// step, so Ctrl+Z returns), rename, delete, and compare one with now (drag the wipe). Kept in the document.
import type { Editor } from '../core/editor';
import { uid } from '@forge/drawing/model/factory';
import { PREFS } from './prefs';
import { askText, askYesNo, modal } from './dialogs';
import { h, svgIcon, toast } from './dom';
import { ICONS } from './icons';

async function thumb(ed: Editor): Promise<string> {
  const { rasterize } = await import('../io/png-export');
  const d = ed.store.doc;
  const out = rasterize(ed, { scale: Math.min(1, 240 / Math.max(d.width, d.height)), bleed: false, background: true });
  return out ? out.canvas.toDataURL('image/png') : '';
}

export async function takeSnapshot(ed: Editor, name?: string) {
  const s = ed.store, d = s.doc;
  const list = d.snapshots ?? [];
  const limit = PREFS.snapshots ?? 6;
  const go = async () => {
    const snap = { id: uid('snap'), name: name ?? `Snapshot ${list.length + 1}`, date: Date.now(), data: s.stateText(), thumb: await thumb(ed) };
    d.snapshots = [...list, snap].slice(-limit);
    s.emit('history');
    toast(`Saved “${snap.name}”`);
  };
  if (list.length >= limit && !name) askYesNo('Snapshots', `This document keeps ${limit} snapshots (Preferences › Files). Drop the oldest, “${list[0].name}”?`, 'Drop and save', () => void go());
  else await go();
}

/** Snapshots as a panel (File › Snapshots…): dock it anywhere; it follows the open document. */
export function snapshotsPanel(ed: Editor): HTMLElement {
  const s = ed.store;
  const body = h('div', { class: 'panel-body snaps snaps-panel' });
  const draw = () => {
    const list = s.doc.snapshots ?? [];
    body.replaceChildren(
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: async () => { await takeSnapshot(ed); draw(); } }, svgIcon(ICONS.plus, 12), 'Take snapshot'),
        h('span', { class: 'hint' }, `${list.length} of ${PREFS.snapshots ?? 6} · saved with the document`)),
      list.length ? h('div', { class: 'snap-list' }, ...[...list].reverse().map((sn) => h('div', { class: 'snap' },
        h('img', { src: sn.thumb, alt: '' }),
        h('div', { class: 'snap-info' }, h('b', {}, sn.name), h('span', {}, new Date(sn.date).toLocaleString())),
        h('div', { class: 'snap-btns' },
          h('button', { class: 'btn small primary', title: 'Go back to this state (Ctrl+Z undoes it)', onclick: () => { s.replaceWith(sn.data, `Restore “${sn.name}”`); toast(`Restored “${sn.name}”`); } }, 'Restore'),
          h('button', { class: 'btn small', title: 'Wipe between this snapshot and now', onclick: () => void compare(ed, sn.thumb, sn.name) }, 'Compare'),
          h('button', { class: 'icon-btn small', title: 'Rename', onclick: () => askText('Rename snapshot', 'Name', sn.name, (v) => { if (v) { sn.name = v; s.emit('history'); draw(); } }) }, svgIcon(ICONS.edit, 12)),
          h('button', { class: 'icon-btn small', title: 'Delete', onclick: () => askYesNo('Delete snapshot', `Delete “${sn.name}”?`, 'Delete', () => { s.doc.snapshots = list.filter((x) => x !== sn); s.emit('history'); draw(); }) }, svgIcon(ICONS.trash, 12)))))) :
        h('p', { class: 'hint' }, 'No snapshots yet. Take one before trying something big; Restore brings it back.'));
  };
  draw();
  // Another document, a snapshot taken by the shortcut, a rename elsewhere: draw again.
  s.on('history', draw); s.on('load', draw);
  return body;
}

/** Wipe between a snapshot's picture and the document now. */
async function compare(ed: Editor, then: string, name: string) {
  const now = await thumb(ed);
  const wrap = h('div', { class: 'snap-cmp' }, h('img', { src: now, alt: '' }), h('div', { class: 'snap-cmp-a' }, h('img', { src: then, alt: '' })), h('i', { class: 'snap-cmp-bar' }));
  const set = (f: number) => { wrap.style.setProperty('--f', `${Math.max(0, Math.min(1, f)) * 100}%`); };
  set(0.5);
  wrap.onpointerdown = (e) => {
    wrap.setPointerCapture(e.pointerId);
    const r = wrap.getBoundingClientRect();
    const mv = (ev: PointerEvent) => set((ev.clientX - r.left) / r.width);
    mv(e);
    wrap.onpointermove = mv;
    wrap.onpointerup = () => { wrap.onpointermove = null; };
  };
  modal(`Compare — “${name}” (left) and now (right)`, h('div', {}, wrap));
}
