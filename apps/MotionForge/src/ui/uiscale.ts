// Interface scale (Preferences › Interface), SurfacePaint's way (from VectorForge): CSS zoom on the page, with pointer positions, element
// boxes, window size and elementFromPoint read back in page pixels so every drag and popup keeps working, and
// devicePixelRatio raised so the canvas stays sharp.
import { Prefs } from '../state/prefs';

let Z = 1;
let patched = false;
function patchCoords() {
  if (patched) return;
  patched = true;
  const desc = (o: object, k: string) => { let p: object | null = o; while (p && !Object.getOwnPropertyDescriptor(p, k)) p = Object.getPrototypeOf(p); return p ? Object.getOwnPropertyDescriptor(p, k)! : null; };
  const wrapGet = (o: object, k: string, f: (v: number) => number) => {
    const d = desc(o, k);
    if (!d?.get) return;
    const g = d.get;
    Object.defineProperty(o, k, { configurable: true, enumerable: d.enumerable, get(this: unknown) { return f(g.call(this)); } });
  };
  for (const k of ['clientX', 'clientY', 'x', 'y']) wrapGet(MouseEvent.prototype, k, (v) => (Z === 1 ? v : v / Z));
  for (const k of ['innerWidth', 'innerHeight']) wrapGet(window, k, (v) => (Z === 1 ? v : v / Z));
  wrapGet(window, 'devicePixelRatio', (v) => v * Z);
  for (const P of [Element.prototype, Range.prototype] as { getBoundingClientRect(): DOMRect }[]) {
    const g = P.getBoundingClientRect;
    P.getBoundingClientRect = function (this: unknown) { const r = g.call(this); return Z === 1 ? r : new DOMRect(r.x / Z, r.y / Z, r.width / Z, r.height / Z); };
  }
  const efp = Document.prototype.elementFromPoint;
  Document.prototype.elementFromPoint = function (this: Document, x: number, y: number) { return efp.call(this, x * Z, y * Z); };
}

export function applyUIScale() {
  const z = Math.max(0.8, Math.min(1.5, Prefs.uiScale || 1));
  if (z !== 1) patchCoords();
  if (z === Z && (document.documentElement.style.zoom || '1') === String(z === 1 ? '1' : z)) return;
  Z = z;
  document.documentElement.style.zoom = z === 1 ? '' : String(z);
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}
