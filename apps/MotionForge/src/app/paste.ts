// Copy and paste through the system clipboard, as in VectorForge: Ctrl+V with a picture on the clipboard (a
// screenshot, an image copied in a browser or an image file copied in Explorer) puts it in the composition as an
// image layer, saved in the project like an imported one; SVG text comes in as an SVG. Objects copied in another app of
// the suite come in as layers. Copied layers are put there the same way (an SVG carrying them: io/drawing-files.ts), so
// VectorForge, SurfacePaint and other MotionForge windows can paste them; keyframes leave only a marker.
import { Docs } from '../core/documents';
import { uid } from '@forge/motion/core/util';
import { Importer } from '../io/importer';
import { readFileAs } from '../io/persistence';
import { S, selLayers } from '../state/app-state';
import { doCopy, doCut, doPaste } from './edit-actions';
import { drawingOn, extractBundle } from '@forge/drawing/exchange';
import { selectionDrawing } from '../io/drawing-files';
import { pasteDrawing } from '../io/vforge-import';
import { noteClipText } from '../ui/components/props';
import { typing } from './keymap';

const MARK = 'motionforge-clipboard:';
let marker = '';
/** Whether a copy has something to take (keyframes or layers). */
const canCopy = () => S.selKeys.size > 0 || selLayers().length > 0;
const pastedName = () => 'Pasted image';

/** A picture or SVG from clipboard contents: true when one was taken. */
async function pasteData(files: File[], text: string): Promise<boolean> {
  const bundle = extractBundle(text);
  if (bundle) { await pasteDrawing(bundle); return true; }
  const pics = files.filter((f) => /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(f.name));
  if (pics.length) {
    for (const f of pics) {
      if (f.type === 'image/svg+xml' || /\.svg$/i.test(f.name)) await Importer.files([f]);
      else await Importer.image(await readFileAs(f), f.name && !/^image\.\w+$/i.test(f.name) ? f.name : pastedName());
    }
    return true;
  }
  if (files.length) { await Importer.files(files); return true; }
  if (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) { await Importer.files([new File([text], 'Pasted.svg', { type: 'image/svg+xml' })]); return true; }
  return false;
}

/* Ctrl+C / X / V are left to the browser so its copy, cut and paste events (which carry the clipboard) come here.
   Should one not come (a host that swallows the key), the command runs on its own a moment later. */
let waiting: { id: string; timer: number } | null = null;
export function clipboardKey(id: string, run: () => void) {
  if (waiting) clearTimeout(waiting.timer);
  waiting = { id, timer: window.setTimeout(() => { waiting = null; run(); }, 120) };
}
const arrived = () => { if (waiting) { clearTimeout(waiting.timer); waiting = null; } };

/** Ctrl+C / Ctrl+X / Ctrl+V outside text fields. */
export function initClipboard() {
  const copy = (e: ClipboardEvent, cut: boolean) => {
    arrived();
    if (typing(e) || Docs.home || !canCopy()) return;
    e.preventDefault();
    marker = MARK + uid('c');
    // The layers as they are now, before a cut removes them.
    if (!S.selKeys.size) try { marker = selectionDrawing().svg; e.clipboardData?.setData('image/svg+xml', marker); } catch (err) { console.error(err); }
    if (cut) doCut(); else doCopy();
    e.clipboardData?.setData('text/plain', marker);
    noteClipText(marker);
  };
  document.addEventListener('copy', (e) => copy(e, false));
  document.addEventListener('cut', (e) => copy(e, true));
  document.addEventListener('paste', (e) => {
    arrived();
    if (typing(e) || Docs.home) return;
    e.preventDefault();
    const dt = e.clipboardData, text = dt?.getData('text/plain') ?? '';
    if (marker && text.replace(/\r/g, '') === marker) { doPaste(); return; }
    const files = Array.from(dt?.files ?? []);
    if (!files.length) for (const it of Array.from(dt?.items ?? [])) if (it.kind === 'file') { const f = it.getAsFile(); if (f) files.push(f); }
    void pasteData(files, drawingOn(dt) || text).then((took) => { if (!took) doPaste(); });
  });
}

/** Edit › Paste from a menu (no paste event): read the clipboard, falling back to MotionForge's own copy. */
export async function pasteFromMenu() {
  try {
    const items = await navigator.clipboard.read();
    const files: File[] = [];
    let text = '';
    for (const it of items) {
      const pic = it.types.find((t) => t.startsWith('image/'));
      if (pic && !(it.types.includes('text/plain') && extractBundle(text = await (await it.getType('text/plain')).text()))) { const b = await it.getType(pic); files.push(new File([b], pic === 'image/svg+xml' ? 'Pasted.svg' : 'image.' + pic.slice(6), { type: pic })); }
      else if (!text && it.types.includes('text/plain')) text = await (await it.getType('text/plain')).text();
    }
    if (!(marker && text === marker) && await pasteData(files, text)) return;
  } catch { /* no clipboard access here: paste what MotionForge copied */ }
  doPaste();
}
