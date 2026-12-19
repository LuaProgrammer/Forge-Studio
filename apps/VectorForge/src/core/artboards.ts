// Artboards (Illustrator): the page is artboard 1, at (0, 0) with the document's size; more can sit anywhere beside
// it (`doc.artboards`). Moving the page moves everything else the other way instead (the page is the origin), so
// to the eye it is the same as moving it. Artwork whose center lies on an artboard moves and is copied with it.
import type { Rect, Vec } from '@forge/drawing/math/matrix';
import type { Store } from '@forge/drawing/model/store';
import type { Artboard, VDocument } from '@forge/drawing/model/types';
import { selectionBounds, worldBounds } from '@forge/drawing/geometry/compute';
import { translateWorld } from '@forge/drawing/commands';
import { captureNodes, placeNodes } from '@forge/drawing/placement';
import { uid } from '@forge/drawing/model/factory';

export const PAGE = 'page';
export interface AB extends Rect { id: string; name: string }

/** Every artboard, the page first (none at all after every artboard was deleted: `doc.noPage`). */
export function allArtboards(doc: VDocument): AB[] {
  return [...(doc.noPage ? [] : [{ id: PAGE, name: doc.pageName || 'Artboard 1', x: 0, y: 0, w: doc.width, h: doc.height }]), ...(doc.artboards ?? []).map((a) => ({ ...a }))];
}
/** The page as a rectangle even when there are no artboards (what the numbers behind it still say). */
const pageBox = (doc: VDocument): AB => ({ id: PAGE, name: doc.pageName || 'Artboard 1', x: 0, y: 0, w: doc.width, h: doc.height });
export const artboardById = (doc: VDocument, id: string) => allArtboards(doc).find((a) => a.id === id) ?? null;
/** The topmost artboard under a point (the last one drawn wins). */
export function artboardAt(doc: VDocument, p: Vec, pad = 0): AB | null {
  const all = allArtboards(doc);
  for (let i = all.length - 1; i >= 0; i--) { const a = all[i]; if (p.x >= a.x - pad && p.x <= a.x + a.w + pad && p.y >= a.y - pad && p.y <= a.y + a.h + pad) return a; }
  return null;
}
/** The artboard most of a rectangle is on (for "the focused artboard" and export). */
export function artboardOf(doc: VDocument, r: Rect): AB {
  let best = allArtboards(doc)[0] ?? pageBox(doc), area = -1;
  for (const a of allArtboards(doc)) {
    const w = Math.min(a.x + a.w, r.x + r.w) - Math.max(a.x, r.x), h = Math.min(a.y + a.h, r.y + r.h) - Math.max(a.y, r.y);
    const ar = Math.max(0, w) * Math.max(0, h);
    if (ar > area) { area = ar; best = a; }
  }
  return best;
}

/** Top-level objects (inside layers) whose center lies on the artboard. */
export function artworkOn(s: Store, a: Rect): string[] {
  const out: string[] = [];
  for (const lid of s.doc.root) {
    const L = s.get(lid);
    const kids = L?.type === 'layer' ? L.children : [lid];
    for (const id of kids) {
      const n = s.get(id);
      if (!n || n.locked) continue;
      const b = worldBounds(s, id);
      if (!b) continue;
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      if (cx >= a.x && cx <= a.x + a.w && cy >= a.y && cy <= a.y + a.h) out.push(id);
    }
  }
  return out;
}

/** Next free "Artboard N" name. */
export function nextName(doc: VDocument) {
  const used = new Set(allArtboards(doc).map((a) => a.name));
  let i = allArtboards(doc).length + 1;
  while (used.has(`Artboard ${i}`)) i++;
  return `Artboard ${i}`;
}

export function addArtboard(s: Store, r: Rect, name = nextName(s.doc)): Artboard {
  // The first artboard after all were deleted becomes the page: the world moves so it sits at the origin.
  if (s.doc.noPage) {
    s.doc.noPage = false; s.doc.pageName = name;
    setArtboardRect(s, PAGE, { x: Math.round(r.x * 100) / 100, y: Math.round(r.y * 100) / 100, w: Math.max(1, r.w), h: Math.max(1, r.h) }, false);
    return { id: PAGE, name, x: 0, y: 0, w: s.doc.width, h: s.doc.height };
  }
  const a: Artboard = { id: uid('ab'), name, x: Math.round(r.x * 100) / 100, y: Math.round(r.y * 100) / 100, w: Math.max(1, r.w), h: Math.max(1, r.h) };
  s.doc.artboards = [...(s.doc.artboards ?? []), a];
  s.emit('change');
  return a;
}

/**
 * Move and / or resize an artboard. `moveArt`: what was on it moves along (only when it moves, not when resized).
 * Returns how far the whole world moved (the page as artboard 1 moves by moving everything else), so the caller can
 * pan the view by the same amount and nothing jumps on screen.
 */
export function setArtboardRect(s: Store, id: string, r: Rect, moveArt: boolean, art?: string[]): Vec {
  const d = s.doc, cur = artboardById(d, id);
  if (!cur) return { x: 0, y: 0 };
  const w = Math.max(1, r.w), h = Math.max(1, r.h);
  const dx = r.x - cur.x, dy = r.y - cur.y;
  const items = moveArt && (dx || dy) ? art ?? artworkOn(s, cur) : [];
  if (id === PAGE) {
    d.width = w; d.height = h;
    // The page stays at the origin: its artwork stays put, everything else moves the other way.
    if (dx || dy) {
      const keep = new Set(items);
      for (const lid of d.root) {
        const L = s.get(lid);
        for (const nid of L?.type === 'layer' ? L.children : [lid]) if (!keep.has(nid)) translateWorld(s, nid, -dx, -dy);
      }
      d.artboards = (d.artboards ?? []).map((a) => ({ ...a, x: a.x - dx, y: a.y - dy }));
      d.guides = d.guides.map((g) => ({ ...g, pos: g.pos - (g.axis === 'x' ? dx : dy) }));
    }
    s.emit('change');
    return { x: dx, y: dy };
  }
  d.artboards = (d.artboards ?? []).map((a) => (a.id === id ? { ...a, x: r.x, y: r.y, w, h } : a));
  for (const nid of items) translateWorld(s, nid, dx, dy);
  s.emit('change');
  return { x: 0, y: 0 };
}

/** A copy of an artboard and what's on it, to its right with a gap. */
export function duplicateArtboard(s: Store, id: string, at?: Vec): Artboard | null {
  const a = artboardById(s.doc, id);
  if (!a) return null;
  const gap = Math.max(20, Math.round(Math.min(a.w, a.h) * 0.1));
  const all = allArtboards(s.doc);
  let x = at?.x ?? a.x + a.w + gap;
  const y = at?.y ?? a.y;
  // Keep going right until the copy doesn't sit on another artboard.
  if (!at) while (all.some((b) => x < b.x + b.w && b.x < x + a.w && y < b.y + b.h && b.y < y + a.h)) x += a.w + gap;
  const art = artworkOn(s, a);
  const nb = addArtboard(s, { x, y, w: a.w, h: a.h }, `${a.name} copy`);
  if (art.length) {
    const bundle = captureNodes(s, art);
    const b0 = art.map((n) => worldBounds(s, n)!).filter(Boolean);
    const cx = (Math.min(...b0.map((b) => b.x)) + Math.max(...b0.map((b) => b.x + b.w))) / 2, cy = (Math.min(...b0.map((b) => b.y)) + Math.max(...b0.map((b) => b.y + b.h))) / 2;
    placeNodes(s, bundle, { x: cx + (x - a.x), y: cy + (y - a.y) });
  }
  return nb;
}

/** Remove an artboard (removing the page makes the next one the page; the last one leaves none: `doc.noPage`). */
export function deleteArtboard(s: Store, id: string, withArt = false): boolean {
  const d = s.doc;
  const others = d.artboards ?? [];
  if (d.noPage && id === PAGE) return false;
  if (id === PAGE) {
    if (!others.length) {
      if (withArt) for (const nid of artworkOn(s, { x: 0, y: 0, w: d.width, h: d.height })) s.remove(nid);
      d.noPage = true;
      s.emit('change');
      return true;
    }
    const next = others[0];
    if (withArt) for (const nid of artworkOn(s, { x: 0, y: 0, w: d.width, h: d.height })) s.remove(nid);
    d.artboards = others.slice(1);
    d.pageName = next.name;
    // The next artboard becomes the page: the world moves so it sits at the origin.
    setArtboardRect(s, PAGE, { x: next.x, y: next.y, w: next.w, h: next.h }, false);
    return true;
  }
  const a = others.find((x) => x.id === id);
  if (!a) return false;
  if (withArt) for (const nid of artworkOn(s, a)) s.remove(nid);
  d.artboards = others.filter((x) => x.id !== id);
  s.emit('change');
  return true;
}

/** What "the whole document" means for an export: the page, or (with no artboards) everything that is drawn. */
export function documentArea(s: Store): Rect {
  const d = s.doc;
  if (!d.noPage) return { x: 0, y: 0, w: d.width, h: d.height };
  const b = selectionBounds(s, d.root.flatMap((id) => { const n = s.get(id); return n?.type === 'layer' ? n.children : [id]; }));
  return b && b.w > 0 && b.h > 0 ? { x: Math.floor(b.x), y: Math.floor(b.y), w: Math.max(1, Math.ceil(b.x + b.w) - Math.floor(b.x)), h: Math.max(1, Math.ceil(b.y + b.h) - Math.floor(b.y)) } : { x: 0, y: 0, w: d.width, h: d.height };
}

export function renameArtboard(s: Store, id: string, name: string) {
  if (id === PAGE) s.doc.pageName = name;
  else s.doc.artboards = (s.doc.artboards ?? []).map((a) => (a.id === id ? { ...a, name } : a));
  s.emit('change');
}
