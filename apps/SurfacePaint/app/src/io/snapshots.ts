// Project snapshots: named copies of the whole project at a moment, kept inside the project file (snapshots/), to go
// back to or compare against. Each one is a full project (.sfp inside the .sfp, stored as it is: already compressed),
// so a project keeps at most PREFS.snapshots of them (4 by default, up to 10): files would grow quietly otherwise.
import JSZip from 'jszip';
import { h, esc, bus } from '../util';
import { S } from '../core/state';
import { M } from '../core/model';
import { PREFS } from '../core/prefs';
import { modal, btn, tips } from '../ui/widgets';
import { toast } from '../ui/toast';

export interface Snapshot { id: string; name: string; date: number; blob: Blob; thumb: Blob | null; view?: any }
/** The open project's snapshots, oldest first. */
export const SNAP = { list: [] as Snapshot[] };
export const MAX_SNAPSHOTS = 10;
export const snapshotLimit = () => Math.max(1, Math.min(MAX_SNAPSHOTS, Math.round(+PREFS.snapshots || 4)));
const fmtSize = (b: number) => (b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1024 / 1024).toFixed(1) + ' MB');
const fmtDate = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---------------------------------------------------------------- in the project file
/** Called by buildProjectZip: the snapshots go into snapshots/ (stored, not compressed again). */
export function snapshotsToZip(zip: JSZip) {
  if (!SNAP.list.length) return;
  const index = SNAP.list.map((s) => ({ id: s.id, name: s.name, date: s.date, thumb: !!s.thumb, view: s.view || null }));
  zip.file('snapshots/index.json', JSON.stringify(index, null, 1));
  for (const s of SNAP.list) {
    zip.file(`snapshots/${s.id}.sfp`, s.blob, { compression: 'STORE' });
    if (s.thumb) zip.file(`snapshots/${s.id}.png`, s.thumb, { compression: 'STORE' });
  }
}
/** Called when a project opens: its snapshots (none for an older file). */
export async function snapshotsFromZip(zip: JSZip) {
  const out: Snapshot[] = [];
  try {
    const ix = zip.file('snapshots/index.json');
    if (ix) for (const e of JSON.parse(await ix.async('string'))) {
      const f = zip.file(`snapshots/${e.id}.sfp`); if (!f) continue;
      const t = zip.file(`snapshots/${e.id}.png`);
      out.push({ id: String(e.id), name: String(e.name || 'Snapshot'), date: +e.date || 0, view: e.view || undefined, blob: await f.async('blob'), thumb: t ? new Blob([await t.async('arraybuffer')], { type: 'image/png' }) : null });
    }
  } catch (e) { console.warn('snapshots', e); }
  SNAP.list = out; bus.emit('snapshots');
}

// ---------------------------------------------------------------- actions
/** Take a snapshot of the project as it is now. At the limit, the oldest one makes room (asked first unless `quiet`). */
export async function takeSnapshot(name?: string, o: { quiet?: boolean } = {}): Promise<Snapshot | null> {
  if (!M.model) { toast('Open a project first.', 'bad'); return null; }
  const lim = snapshotLimit();
  if (SNAP.list.length >= lim) {
    const old = SNAP.list[0];
    if (!o.quiet) {
      const ok = await modal('Replace the oldest snapshot?', `<p>This project keeps up to ${lim} snapshot${lim === 1 ? '' : 's'} (Edit › Preferences › Files). Taking a new one removes the oldest: <b>${esc(old.name)}</b> (${esc(fmtDate(old.date))}).</p>`,
        [{ label: 'Cancel', value: false }, { label: 'Replace it', value: true, primary: true }], { width: 440 });
      if (!ok) return null;
    }
    SNAP.list.splice(0, SNAP.list.length - lim + 1);
  }
  const { buildProjectZip } = await import('./project');
  const { captureView, framedPose } = await import('../viewport/viewport');
  const { thumbnailCamera, presetWorld } = await import('../viewport/campresets');
  // the whole model: through the project's thumbnail camera, else framed from the usual angle (Compare looks from here again)
  const tc = thumbnailCamera(); const w = tc ? presetWorld(tc) : framedPose(32, 480 / 300);
  const view = { pos: w.pos.toArray(), target: w.target.toArray(), fov: w.fov };
  const [blob, thumb] = await Promise.all([buildProjectZip({ snapshots: false }), captureView(480, 300, w).catch(() => null)]);
  const s: Snapshot = { id: newId(), name: name?.trim() || `Snapshot ${fmtDate(Date.now())}`, date: Date.now(), blob, thumb, view };
  SNAP.list.push(s); S.dirty = true; bus.emit('snapshots'); bus.emit('dirty');
  return s;
}
/** Go back to a snapshot. `keepNow`: snapshot the current state first, so the step back can itself be undone. */
export async function restoreSnapshot(id: string, keepNow: boolean) {
  const s = SNAP.list.find((x) => x.id === id); if (!s) return;
  if (keepNow && !(await takeSnapshot(`Before restoring “${s.name}”`, { quiet: true }))) return;
  const keep = SNAP.list.slice(); const path = S.projectPath, pname = S.projectName;
  const { openProjectBlob } = await import('./project');
  await openProjectBlob(s.blob, pname);
  // the restored state belongs to the same project, with all its snapshots
  SNAP.list = keep; S.projectPath = path; S.projectName = pname; S.dirty = true;
  bus.emit('snapshots'); bus.emit('dirty');
  toast(`Restored “${s.name}”. Save to keep it.`, 'ok');
}
export function deleteSnapshot(id: string) {
  const i = SNAP.list.findIndex((x) => x.id === id); if (i < 0) return;
  SNAP.list.splice(i, 1); S.dirty = true; bus.emit('snapshots'); bus.emit('dirty');
}
export function renameSnapshot(id: string, name: string) {
  const s = SNAP.list.find((x) => x.id === id); if (!s || !name.trim()) return;
  s.name = name.trim(); S.dirty = true; bus.emit('snapshots'); bus.emit('dirty');
}

// ---------------------------------------------------------------- the window
let urls: string[] = [];
const urlOf = (b: Blob | null) => { if (!b) return ''; const u = URL.createObjectURL(b); urls.push(u); return u; };
/** File › Snapshots…: the list, with take / restore / compare / rename / delete. */
export async function snapshotsDialog() {
  if (!M.model) { toast('Open a project first.', 'bad'); return; }
  const body = h('div.snaps');
  const draw = () => {
    urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
    const lim = snapshotLimit();
    const head = h('div.row.snaps-head', {},
      h('span', { html: `<b>${SNAP.list.length} / ${lim}</b> <span class="dim">snapshots in this project</span>` }), h('div.grow'),
      btn('Take a snapshot', async () => { const nm = await askName(`Snapshot ${SNAP.list.length + 1}`); if (nm != null) { await takeSnapshot(nm); draw(); } }, 'small primary', 'Keep a copy of the project as it is now'));
    const rows = SNAP.list.slice().reverse().map((s) => h('div.snap', {},
      s.thumb ? h('img.snap-pic', { src: urlOf(s.thumb), alt: '' }) : h('div.snap-pic.empty'),
      h('div.snap-info', {}, h('div.snap-name', { text: s.name }), h('div.dim', { text: `${fmtDate(s.date)} · ${fmtSize(s.blob.size)}` }),
        h('div.row.snap-btns', {},
          btn('Restore', async () => {
            const v = await modal(`Restore “${s.name}”?`, `<p>The project goes back to how it was then. You can save the current state as a snapshot first, to come back to it.</p>`,
              [{ label: 'Cancel', value: null }, { label: 'Restore without saving', value: 'plain' }, { label: 'Snapshot now, then restore', value: 'keep', primary: true }], { width: 480 });
            if (!v) return; close(); await restoreSnapshot(s.id, v === 'keep');
          }, 'small', 'Go back to this snapshot'),
          btn('Compare', () => void compareSnapshot(s), 'small', 'See it beside the current state'),
          btn('Rename', async () => { const nm = await askName(s.name); if (nm) { renameSnapshot(s.id, nm); draw(); } }, 'small ghost'),
          btn('Delete', async () => { const ok = await modal('Delete this snapshot?', `<p><b>${esc(s.name)}</b> is removed from the project when you save.</p>`, [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, danger: true, primary: true }], { width: 400 }); if (ok) { deleteSnapshot(s.id); draw(); } }, 'small ghost')))));
    const total = SNAP.list.reduce((a, s) => a + s.blob.size, 0);
    body.replaceChildren(head,
      rows.length ? h('div.snap-list', {}, ...rows) : h('div.dim.snaps-empty', { text: 'No snapshots yet. Take one before a big change, to come back to it later.' }),
      tips([`Snapshots are saved inside the project file: they add about ${fmtSize(total || 0)} to it now, and each one is about the size of the whole project.`,
        `A project keeps up to ${lim} (Edit › Preferences › Files); a new one past that replaces the oldest.`]));
  };
  let close: (v?: any) => void = () => {};
  const off = bus.on('snapshots', () => { if (body.isConnected) draw(); });
  draw();
  await modal('Snapshots', body, [{ label: 'Close', value: null, primary: true }], { width: 620, onOpen: (_r, c) => { close = c; } });
  off(); urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
}
async function askName(def: string): Promise<string | null> {
  const inp = h('input.inp', { type: 'text', value: def, 'aria-label': 'Snapshot name' }) as HTMLInputElement;
  const v = await modal('Snapshot name', h('div.form', {}, inp), [{ label: 'Cancel', value: null }, { label: 'OK', value: 'ok', primary: true }],
    { width: 380, onOpen: (_r, c) => { setTimeout(() => { inp.focus(); inp.select(); }, 0); inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') c('ok'); }); } });
  return v === 'ok' ? inp.value.trim() || def : null;
}
/** The snapshot's picture and the current view (same size), with a divider to drag between them. */
async function compareSnapshot(s: Snapshot) {
  const { captureView, framedPose } = await import('../viewport/viewport');
  const THREE = await import('three');
  const v = s.view?.pos ? { pos: new THREE.Vector3().fromArray(s.view.pos), target: new THREE.Vector3().fromArray(s.view.target), fov: +s.view.fov || 32 } : framedPose(32, 480 / 300);
  const now = await captureView(480, 300, v).catch(() => null);
  if (!s.thumb || !now) { toast('There is no picture to compare (the 3D view is hidden).', 'bad'); return; }
  const a = urlOf(s.thumb), b = urlOf(now);
  const top = h('div.cmp-top', {}, h('img', { src: b, alt: 'Now' }));
  const bar = h('div.cmp-bar');
  const box = h('div.cmp', {}, h('img', { src: a, alt: s.name }), top, bar, h('span.cmp-l', { text: s.name }), h('span.cmp-r', { text: 'Now' }));
  const set = (f: number) => { f = Math.max(0, Math.min(1, f)); top.style.clipPath = `inset(0 0 0 ${f * 100}%)`; bar.style.left = f * 100 + '%'; };
  set(0.5);
  box.addEventListener('pointerdown', (e) => {
    box.setPointerCapture(e.pointerId); const r = box.getBoundingClientRect(); set((e.clientX - r.left) / r.width);
    const mv = (ev: PointerEvent) => set((ev.clientX - r.left) / r.width);
    box.addEventListener('pointermove', mv); box.addEventListener('pointerup', () => box.removeEventListener('pointermove', mv), { once: true });
  });
  await modal(`Compare: ${s.name}`, h('div', {}, box, h('div.dim', { text: 'Drag across the picture: the snapshot on the left, the project now on the right, from the same camera.' })),
    [{ label: 'Close', value: null, primary: true }], { width: 560 });
}

// a closed project takes its snapshots along
bus.on('model', () => { if (!M.model && SNAP.list.length) { SNAP.list = []; bus.emit('snapshots'); } });
