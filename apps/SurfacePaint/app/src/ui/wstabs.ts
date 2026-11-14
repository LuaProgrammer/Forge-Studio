import { BRAND } from '../brand';
// Workspace tabs (like Photoshop's document tabs), in the menu bar: Texture Painting, Material Lab and Material Graph,
// each shown while it has something open. One click switches. The workspaces you are not in are unloaded: a painting
// project is packed into memory (the same file Save writes) and its GPU memory freed, then opened again from it when
// you come back (its undo history starts over); Material Lab and Material Graph keep their material and undo, and free
// their GPU memory when left. The home button shows the start screen, with everything kept as it was.
import { h, bus, esc } from '../util';
import { icon } from './icons';
import { toast } from './toast';
import { busy } from './progress';
import { modal } from './widgets';
import { S, ASIDE } from '../core/state';
import { M } from '../core/model';
import { buildProjectZip, openProjectBlob, downloadBlob } from '../io/project';
import { closeProject } from '../io/meshio';
import { api, isOnline } from '../io/api';
import { confirmDiscard } from './dialogs';
import { isUVEditorOpen, openUVEditing, closeUVEditing } from '../uvedit';
import { openMatLab, exitMatLab, matLabActive, materialSession, closeMaterialSession, matHooks, type Kind } from '../proc/matlab';

type Tab = 'paint' | 'uv' | Kind;
const TABS: { id: Tab; name: string; icon: string }[] = [
  { id: 'paint', name: 'Texture Painting', icon: 'brush' }, { id: 'uv', name: 'UV Editing', icon: 'uv' }, { id: 'stack', name: 'Material Lab', icon: 'sphere' }, { id: 'graph', name: 'Material Graph', icon: 'nodes' },
];
let switching = false, unparking = false;
const kindNow = (): Kind | null => (matLabActive() ? (document.body.classList.contains('mg-on') ? 'graph' : 'stack') : null);
/** The tab you are in (null: the start screen). */
export function activeTab(): Tab | null { const k = kindNow(); if (k) return k; return M.model ? (isUVEditorOpen() ? 'uv' : 'paint') : null; }
function info(id: Tab): { name: string; dirty: boolean } | null {
  // UV Editing works on the painting project: its tab shows while there is one
  if (id === 'uv') return M.model ? { name: S.projectName || S.name, dirty: S.dirty } : ASIDE.painting ? { name: ASIDE.painting.label, dirty: ASIDE.painting.dirty } : null;
  if (id === 'paint') { if (M.model) return { name: S.projectName || S.name, dirty: S.dirty }; const a = ASIDE.painting; return a ? { name: a.label, dirty: a.dirty } : null; }
  const s = materialSession(id); return s ? { name: s.name, dirty: s.dirty } : null;
}
/** Pack the painting project into memory and free it (the Texture Painting tab stays, to open it again). */
export async function paintingAside(): Promise<boolean> {
  if (!M.model) return true;
  return busy('Setting ' + (S.projectName || S.name) + ' aside…', async () => {
    let blob: Blob;
    try { blob = await buildProjectZip(); } catch (e: any) { toast('Could not set the project aside (' + (e?.message || e) + '); it stays open.', 'bad'); return false; }
    ASIDE.painting = { blob, name: S.projectName || S.name, path: S.projectPath ?? null, dirty: S.dirty, saved: S.lastSaved ?? null, label: S.projectName || S.name };
    // unsaved work set aside is also autosaved, so it can be recovered if the app closes
    if (S.dirty && isOnline()) api.autosave(S.projectName || S.name, blob).catch(() => {});
    closeProject(); return true;
  });
}
async function paintingBack() {
  const a = ASIDE.painting; if (!a) return;
  await busy('Opening ' + a.label + '…', async () => {
    unparking = true;
    try { await openProjectBlob(a.blob, a.name); } finally { unparking = false; }
    S.projectName = a.name; S.projectPath = a.path; S.dirty = a.dirty; S.lastSaved = a.saved ?? S.lastSaved; ASIDE.painting = null;
    bus.emit('project');
  });
}
/** Save the project set aside, without opening it (Save or Save as through the server, else a download). */
export async function saveAside(): Promise<boolean> {
  const a = ASIDE.painting; if (!a) return true;
  try {
    if (!isOnline()) { downloadBlob(a.blob, a.name + '.sfp'); a.dirty = false; return true; }
    const r = a.path ? await api.saveProjectFile(a.path, a.blob) : await api.saveProject(a.name, a.blob);
    a.dirty = false; a.name = a.label = r.name; toast('Saved ' + r.name, 'ok'); return true;
  } catch (e: any) { toast('Could not save ' + a.label + ' (' + (e?.message || e) + ')', 'bad'); return false; }
}
/** Before a new or opened project replaces the one set aside: save it, leave it, or stay. */
export async function confirmAsideDiscard(): Promise<boolean> {
  const a = ASIDE.painting; if (!a || !a.dirty) return true;
  const v = await modal('Save changes to ' + a.label + '?', `<p><b>${esc(a.label)}</b> (in the Texture Painting tab) has changes that are not saved. A new project in Texture Painting replaces it.</p>`,
    [{ label: 'Cancel', value: null }, { label: 'Don’t save', value: 'discard' }, { label: 'Save', value: 'save', primary: true }], { width: 440 });
  if (v === 'save') return saveAside();
  if (v === 'discard') { a.dirty = false; return true; }
  return false;
}
/** Go to a tab: the one you are in is set aside first. */
let pending: Tab | 'home' | null = null;
export const isSwitching = () => switching;
export async function switchTo(id: Tab | 'home'): Promise<void> {
  // a click while a switch runs is kept: the last one wins once it is done
  if (switching) { pending = id; return; }
  const cur = activeTab(); if (cur === id || (id === 'home' && !cur)) return;
  switching = true;
  try {
    // UV Editing is a mode of the painting project: leaving it applies, entering it needs the project open
    if (cur === 'uv') { closeUVEditing(); if (id === 'paint') return; }
    if (id === 'uv') { if (cur !== 'paint' && cur !== 'uv') { if (cur) exitMatLab(); await paintingBack(); } openUVEditing(); return; }
    if (cur && cur !== 'paint' && cur !== 'uv') exitMatLab();
    if (cur === 'paint' && !(await paintingAside())) return;
    if (id === 'paint') await paintingBack();
    else if (id !== 'home') await busy('Opening ' + TABS.find((t) => t.id === id)!.name + '…', () => openMatLab(null, null, null, true, id));
  } finally { switching = false; draw(); }
  if (pending) { const p = pending; pending = null; return switchTo(p); }
}
async function closeTab(id: Tab) {
  if (id === 'uv') { if (isUVEditorOpen()) closeUVEditing(); draw(); return; }
  if (id === 'paint') {
    if (M.model) { if (!(await confirmDiscard())) return; closeProject(); }
    else if (ASIDE.painting) { if (!(await confirmAsideDiscard())) return; ASIDE.painting = null; }
  } else if (!(await closeMaterialSession(id))) return;
  draw(); bus.emit('project');
}

let bar: HTMLElement | null = null;
/** Set by app.ts: the + after the tabs (opens the start screen over the app). */
export const tabHooks = { newTab: () => {} };
function draw() {
  if (!bar) return; const act = activeTab();
  const tabs = TABS.map((t) => ({ t, i: info(t.id) })).filter((x) => x.i);
  bar.replaceChildren(
    h('button.wst-home' + (act ? '' : '.on'), { type: 'button', title: 'Start screen (everything open stays in its tab)', 'aria-label': 'Start screen', html: icon('grid', 14), onclick: () => void switchTo('home') }),
    ...tabs.map(({ t, i }) => {
      const on = act === t.id;
      // Texture Painting and UV Editing are the same project: the one you are not in is not set aside
      const sib = (t.id === 'paint' || t.id === 'uv') && (act === 'paint' || act === 'uv');
      const b = h('div.wst' + (on ? '.on' : '') + (on || sib ? '' : '.parked'), { role: 'tab', 'aria-selected': String(on), tabindex: 0, 'data-tab': t.id,
        title: `${t.name}: ${i!.name}${i!.dirty ? ' (unsaved changes)' : ''}${on ? '' : sib ? (t.id === 'uv' ? '\nEdit this project’s UVs' : '\nBack to painting (applies the UVs)') : '\nSet aside to free memory: click to open it again'}` },
        h('span.wst-ic', { html: icon(t.icon, 13) }), h('span.wst-ws', { text: t.name }), h('span.wst-sep', { text: '·' }), h('span.wst-n', { text: i!.name }),
        i!.dirty ? h('span.wst-dot', { text: '●' }) : '',
        h('button.wst-x', { type: 'button', 'aria-label': 'Close ' + t.name, title: 'Close', html: icon('close', 10), onclick: (e: Event) => { e.stopPropagation(); void closeTab(t.id); } }));
      b.addEventListener('click', () => void switchTo(t.id));
      b.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); void closeTab(t.id); } });
      b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void switchTo(t.id); } });
      return b;
    }),
    h('button.wst-home.wst-new', { type: 'button', title: 'New project or material: opens the start screen', 'aria-label': 'New', html: icon('plus', 13), onclick: () => tabHooks.newTab() }));
  bar.hidden = !tabs.length;
  const a = act ? info(act) : null; document.title = a ? (a.dirty ? '• ' : '') + a.name + ` – ${BRAND.name}` : `${BRAND.name}`;
}
/** The tab strip, for the menu bar. */
export function workspaceTabs(): HTMLElement {
  bar = h('div.wstabs', { role: 'tablist', 'aria-label': 'Open workspaces' });
  for (const ev of ['project', 'model', 'layers', 'saved', 'dirty', 'ml-changed', 'prefs', 'uvedit']) bus.on(ev, () => requestAnimationFrame(draw));
  setInterval(draw, 1500);   // dirty marks from places that do not announce them
  // a material workspace opening from anywhere (menus, start screen, a file) sets the painting aside instead of closing it
  matHooks.paintingAside = paintingAside;
  // a new project in Texture Painting replaces the one set aside
  bus.on('model', (md: any) => { if (md && !unparking && ASIDE.painting) ASIDE.painting = null; });
  draw(); return bar;
}
