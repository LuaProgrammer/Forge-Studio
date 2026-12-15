// Custom Corners window: paste (or open) an SVG of one corner tile, see it on a 9-sliced box, save it by name.
// Saved corners are listed in every corner style menu; a document keeps a copy of the ones it uses.
import { CodeEditor } from './components/codeeditor';
import { h, svgIcon, toast } from './dom';
import { ICONS, type IconName } from './icons';
import { modal } from './dialogs';
import { PREFS, setPrefs } from './prefs';
import { cornerFromSVG } from '../io/corner-svg';
import { CUSTOM_CORNERS, registerCorner } from '@forge/drawing/geometry/corners';
import { rectGeometry } from '@forge/drawing/geometry/compute';
import { flattenPath } from '@forge/drawing/geometry/path';
import type { CornerStyle } from '@forge/drawing/model/types';

/** Register the saved corners (at startup). */
export function loadCustomCorners() { for (const c of PREFS.customCorners ?? []) registerCorner(c.id, c); }

/** Built-in styles plus every known custom corner, for menus and selects. */
export function cornerChoices(): [CornerStyle, string, IconName][] {
  const list: [CornerStyle, string, IconName][] = [['round', 'Round', 'cornerTL'], ['inverted', 'Inverted round', 'cornerInvTL'], ['chamfer', 'Chamfer', 'cornerChamTL']];
  for (const [id, c] of CUSTOM_CORNERS) list.push([`custom:${id}`, c.name, 'cornerCustTL']);
  return list;
}
export function cornerIcon(cs: CornerStyle): IconName { return cs === 'inverted' ? 'cornerInvTL' : cs === 'chamfer' ? 'cornerChamTL' : cs.startsWith('custom:') ? 'cornerCustTL' : 'cornerTL'; }

export { keepCornerInDoc } from '@forge/drawing/geometry/corners';

/** Draw a box with the profile in all four corners and the 9-slice guides. */
function preview(cv: HTMLCanvasElement, pts: [number, number][] | null) {
  const r = devicePixelRatio || 1, W = cv.clientWidth || 300, H = cv.clientHeight || 200;
  cv.width = W * r; cv.height = H * r;
  const g = cv.getContext('2d')!;
  g.setTransform(r, 0, 0, r, 0, 0);
  g.clearRect(0, 0, W, H);
  const css = getComputedStyle(document.body);
  const acc = css.getPropertyValue('--accent').trim() || '#3b82f6';
  const pad = 18, bw = W - pad * 2, bh = H - pad * 2, rad = Math.min(bw, bh) * 0.3;
  if (pts) registerCorner('__preview', { name: 'Preview', pts });
  const d = rectGeometry(bw, bh, [rad, rad, rad, rad], pts ? 'custom:__preview' : 'chamfer');
  CUSTOM_CORNERS.delete('__preview');
  g.save();
  g.translate(pad, pad);
  // The corner tiles, tinted.
  g.fillStyle = 'rgba(127,127,127,.12)';
  for (const [x, y] of [[0, 0], [bw - rad, 0], [0, bh - rad], [bw - rad, bh - rad]]) g.fillRect(x, y, rad, rad);
  const path = new Path2D();
  for (const ring of flattenPath(d, 0.2)) { ring.pts.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y))); path.closePath(); }
  g.fillStyle = 'rgba(127,127,127,.35)';
  g.fill(path);
  g.strokeStyle = acc; g.lineWidth = 2; g.stroke(path);
  // 9-slice guides.
  g.setLineDash([4, 4]); g.strokeStyle = 'rgba(127,127,127,.8)'; g.lineWidth = 1;
  g.beginPath();
  for (const x of [rad, bw - rad]) { g.moveTo(x + 0.5, -pad / 2); g.lineTo(x + 0.5, bh + pad / 2); }
  for (const y of [rad, bh - rad]) { g.moveTo(-pad / 2, y + 0.5); g.lineTo(bw + pad / 2, y + 0.5); }
  g.stroke();
  g.restore();
  if (!pts) { g.fillStyle = css.getPropertyValue('--muted').trim() || '#888'; g.font = '12px sans-serif'; g.textAlign = 'center'; g.fillText('Paste an SVG to see the corner', W / 2, H / 2); }
}

/** Open the window; `apply` gets the saved style when the person chooses Save and apply. */
export function customCornerDialog(apply?: (cs: CornerStyle) => void) {
  let text = '', rot = 0, mirror = false, pts: [number, number][] | null = null;
  // The shared code editor (SVG colors, line numbers); `area` is its text box.
  const code = new CodeEditor({ lang: 'svg', cls: 'cc-svg', minHeight: 200, placeholder: '<svg viewBox="0 0 100 100">…</svg>\n\nOne corner tile, outer corner at the top left: a filled corner piece, or one open line from the top edge to the left edge.' });
  const area = code.textarea;
  const setText = (t: string) => { code.value = t; };
  const name = h('input', { class: 'cc-name', value: `Corner ${(PREFS.customCorners?.length ?? 0) + 1}`, placeholder: 'Name' }) as HTMLInputElement;
  const cv = h('canvas', { class: 'cc-prev' }) as HTMLCanvasElement;
  const status = h('div', { class: 'hint cc-status' });
  const update = () => {
    pts = text.trim() ? cornerFromSVG(text, { rot, mirror }) : null;
    status.textContent = !text.trim() ? '' : pts ? `${pts.length} points` : 'No shape found in that SVG';
    preview(cv, pts);
  };
  area.addEventListener('input', () => { text = area.value; update(); });
  name.addEventListener('keydown', (e) => e.stopPropagation());
  const tb = (icon: IconName, title: string, fn: () => void) => h('button', { class: 'icon-btn', title, onclick: fn }, svgIcon(ICONS[icon]));
  const paste = async () => { try { setText(text = await navigator.clipboard.readText()); update(); } catch { toast('Paste with Ctrl+V into the box'); area.focus(); } };
  const openFile = () => {
    const inp = h('input', { type: 'file', accept: '.svg,image/svg+xml' }) as HTMLInputElement;
    inp.onchange = async () => { const f = inp.files?.[0]; if (f) { setText(text = await f.text()); if (name.value.startsWith('Corner ')) name.value = f.name.replace(/\.svg$/i, ''); update(); } };
    inp.click();
  };
  const list = h('div', { class: 'cc-list' });
  const renderList = () => {
    const saved = PREFS.customCorners ?? [];
    list.replaceChildren(...(saved.length ? saved.map((c) => h('div', { class: 'cc-item' }, svgIcon(ICONS.cornerCustTL, 14), h('span', {}, c.name),
      apply ? h('button', { class: 'btn small', onclick: () => { apply(`custom:${c.id}`); } }, 'Apply') : null,
      h('button', { class: 'icon-btn small', title: 'Delete (shapes that use it keep it)', onclick: () => { setPrefs({ customCorners: (PREFS.customCorners ?? []).filter((x) => x.id !== c.id) }); renderList(); } }, svgIcon(ICONS.trash, 12)))) : [h('div', { class: 'hint' }, 'No saved corners yet.')]));
  };
  const save = (andApply: boolean) => {
    if (!pts) { toast('Paste an SVG with a corner shape first'); return; }
    const id = Math.random().toString(36).slice(2, 9), c = { id, name: name.value.trim() || 'Custom corner', pts };
    setPrefs({ customCorners: [...(PREFS.customCorners ?? []), c] });
    registerCorner(id, c);
    renderList();
    toast(`Saved “${c.name}”`);
    if (andApply) { apply?.(`custom:${id}`); close(); }
  };
  const body = h('div', { class: 'cc' },
    h('div', { class: 'cc-left' },
      h('div', { class: 'cc-bar' }, tb('paste', 'Paste from the clipboard', paste), tb('folder', 'Open an SVG file…', openFile), h('span', { class: 'spacer' }),
        tb('rotateT', 'Turn the tile 90°', () => { rot = (rot + 1) % 4; update(); }), tb('flipH', 'Mirror across the diagonal', () => { mirror = !mirror; update(); })),
      code.el, status),
    h('div', { class: 'cc-right' }, cv, h('div', { class: 'cc-row' }, name),
      h('div', { class: 'cc-row' }, h('button', { class: 'btn', onclick: () => save(false) }, 'Save'), apply ? h('button', { class: 'btn primary', onclick: () => save(true) }, 'Save and apply') : null),
      h('div', { class: 'cc-head' }, 'Saved corners'), list));
  const close = modal('Custom Corners', body, { wide: true, resizable: true });
  renderList();
  requestAnimationFrame(() => preview(cv, null));
}
