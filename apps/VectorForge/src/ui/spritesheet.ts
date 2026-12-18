// Extensions › Roblox › Sprite Sheet…: pack the selected objects (each top-level object one sprite) or the artboards
// into one PNG, plus a Lua module with every sprite's place. In Roblox the values go straight into an ImageLabel's
// ImageRectOffset / ImageRectSize, so one upload covers a whole icon set:
//     local Sheet = require(path.to.Sheet)
//     Sheet.apply(imageLabel, "Coin")
// Packing is the Rust engine's `pack_rects` (skyline, tallest first), with a JS fallback.
import type { Editor } from '../core/editor';
import { topLevelSelection } from '@forge/drawing/commands';
import { engine } from '@forge/drawing/geometry/boolean';
import { renderRaster } from '../io/png-export';
import { encodePNG } from '../io/png-encode';
import { download, safeName } from '../io/download';
import { dirName, saveDialog, writePath } from '../io/files';
import { native } from '@forge/desktop';
import { modal } from './dialogs';
import { selectField } from './fields';
import { NumberBox } from '@forge/controls/numbox';
import { h, toast } from './dom';

interface Sprite { name: string; canvas: HTMLCanvasElement; w: number; h: number }
interface Settings { source: 'selection' | 'artboards'; scale: number; pad: number; maxW: number; pow2: boolean; bleed: boolean }
const saved: Settings = { source: 'selection', scale: 1, pad: 2, maxW: 1024, pow2: false, bleed: true };

/** JS packing (when the Rust engine isn't loaded): shelves, tallest first. */
function packJS(sizes: { w: number; h: number }[], maxW: number, pad: number): { W: number; H: number; pos: { x: number; y: number }[] } {
  const area = sizes.reduce((a, s) => a + (s.w + pad * 2) * (s.h + pad * 2), 0), widest = Math.max(0, ...sizes.map((s) => s.w + pad * 2));
  const W = Math.ceil(Math.max(widest, Math.min(maxW, Math.sqrt(area) * 1.15)));
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b].h - sizes[a].h);
  const pos = sizes.map(() => ({ x: 0, y: 0 }));
  let x = 0, y = 0, row = 0;
  for (const i of order) {
    const w = sizes[i].w + pad * 2, hh = sizes[i].h + pad * 2;
    if (x + w > W && x > 0) { x = 0; y += row; row = 0; }
    pos[i] = { x: x + pad, y: y + pad };
    x += w; row = Math.max(row, hh);
  }
  return { W, H: y + row, pos };
}

const pow2 = (v: number) => 2 ** Math.ceil(Math.log2(Math.max(1, v)));
const luaName = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

export function spriteSheetDialog(ed: Editor) {
  const s = ed.store, st = saved;
  const preview = h('canvas', { class: 'ss-preview' });
  const info = h('div', { class: 'ss-info' });
  let last: { sheet: HTMLCanvasElement; lua: string; W: number; H: number; sprites: Sprite[] } | null = null;

  /** Render every sprite, pack them, draw the sheet. */
  const build = () => {
    const sprites: Sprite[] = [];
    if (st.source === 'artboards') {
      const abs = [{ id: 'page', name: s.doc.name || 'Page', x: 0, y: 0, w: s.doc.width, h: s.doc.height }, ...(s.doc.artboards ?? [])];
      for (const ab of abs) { const r = renderRaster(ed, { region: { x: ab.x, y: ab.y, w: ab.w, h: ab.h }, scale: st.scale, bleed: st.bleed }); if (r) sprites.push({ name: ab.name, canvas: r.canvas, w: r.width, h: r.height }); }
    } else {
      for (const id of topLevelSelection(s)) { const r = renderRaster(ed, { ids: [id], scale: st.scale, bleed: st.bleed }); if (r) sprites.push({ name: s.get(id)!.name, canvas: r.canvas, w: r.width, h: r.height }); }
    }
    // Unique names (Lua keys).
    const seen = new Map<string, number>();
    for (const sp of sprites) { const n = seen.get(sp.name) ?? 0; seen.set(sp.name, n + 1); if (n) sp.name = `${sp.name} ${n + 1}`; }
    if (!sprites.length) { info.textContent = st.source === 'selection' ? 'Select the objects to put on the sheet (each one is a sprite).' : 'No artboards.'; last = null; preview.width = preview.height = 0; return; }
    const e = engine();
    let W: number, H: number, pos: { x: number; y: number }[];
    if (e.packRects) {
      const o = e.packRects(new Float64Array(sprites.flatMap((sp) => [sp.w, sp.h])), st.maxW, st.pad);
      W = o[0]; H = o[1]; pos = sprites.map((_, i) => ({ x: o[2 + i * 2], y: o[3 + i * 2] }));
    } else ({ W, H, pos } = packJS(sprites, st.maxW, st.pad));
    if (st.pow2) { W = pow2(W); H = pow2(H); }
    W = Math.ceil(W); H = Math.ceil(H);
    const sheet = h('canvas');
    sheet.width = W; sheet.height = H;
    const ctx = sheet.getContext('2d')!;
    sprites.forEach((sp, i) => ctx.drawImage(sp.canvas, Math.round(pos[i].x), Math.round(pos[i].y)));
    const name = safeName(s.doc.name || 'Sheet');
    const rows = sprites.map((sp, i) => `\t\t["${luaName(sp.name)}"] = { Offset = Vector2.new(${Math.round(pos[i].x)}, ${Math.round(pos[i].y)}), Size = Vector2.new(${sp.w}, ${sp.h}) },`);
    const lua = `-- ${name}.png (${W} × ${H}), ${sprites.length} sprites — made with VectorForge.
-- Upload the PNG to Roblox and put its asset id in Image. Then:
--   local Sheet = require(path.to.this)
--   Sheet.apply(imageLabel, "${luaName(sprites[0].name)}")
local Sheet = {
\tImage = "rbxassetid://0",
\tSize = Vector2.new(${W}, ${H}),
\tSprites = {
${rows.join('\n')}
\t},
}

function Sheet.apply(label: ImageLabel | ImageButton, name: string)
\tlocal s = Sheet.Sprites[name]
\tassert(s, "No sprite named " .. name)
\tlabel.Image = Sheet.Image
\tlabel.ImageRectOffset = s.Offset
\tlabel.ImageRectSize = s.Size
end

return Sheet
`;
    last = { sheet, lua, W, H, sprites };
    const k = Math.min(1, 440 / W, 300 / H);
    preview.width = Math.max(1, Math.round(W * k)); preview.height = Math.max(1, Math.round(H * k));
    const pc = preview.getContext('2d')!;
    pc.imageSmoothingQuality = 'high';
    pc.drawImage(sheet, 0, 0, preview.width, preview.height);
    pc.strokeStyle = 'rgba(76,141,255,.6)';
    sprites.forEach((sp, i) => pc.strokeRect(pos[i].x * k + 0.5, pos[i].y * k + 0.5, sp.w * k - 1, sp.h * k - 1));
    info.textContent = `${sprites.length} sprites · ${W} × ${H} px${W > 1024 || H > 1024 ? ' · bigger than Roblox’s 1024 px limit: lower the scale' : ''}`;
  };

  const save = async () => {
    if (!last) return;
    const name = safeName(s.doc.name || 'Sheet');
    const px = last.sheet.getContext('2d')!.getImageData(0, 0, last.W, last.H).data;
    const png = await encodePNG(px, last.W, last.H);
    const p = await saveDialog('Save sprite sheet', `${name}.png`, png, [{ name: 'PNG image', ext: ['png'], mime: 'image/png' }]);
    if (!p) return;
    const luaFile = `${name}.lua`;
    if (native() && /[\\/]/.test(p)) { await writePath(`${dirName(p)}\\${p.replace(/^.*[\\/]/, '').replace(/\.png$/i, '')}.lua`, last.lua); toast(`Saved ${p} and its .lua`); }
    else { download(new Blob([last.lua], { type: 'text/x-lua' }), luaFile, 'text/x-lua'); toast('Saved the sheet and its Lua module'); }
  };

  // The shared number box and dropdown, labels inside (like every panel).
  // Live while dragging (the sheet is rebuilt at most every 120 ms), and once more when let go.
  let liveT = 0;
  const liveBuild = () => { if (liveT) return; liveT = window.setTimeout(() => { liveT = 0; build(); }, 120); };
  const num = (label: string, get: () => number, set: (v: number) => void, min: number, max: number, suffix: string, integer = false) =>
    new NumberBox({ integer, label, get, set: (v, f) => { set(v); if (f) { clearTimeout(liveT); liveT = 0; build(); } else liveBuild(); }, min, max, suffix, prop: null, cls: 'ss-num' }).el;
  const fields = [
    selectField('Sprites', [['selection', 'Selected objects'], ['artboards', 'Artboards']], () => st.source, (v) => { st.source = v; build(); }).el,
    num('Scale', () => st.scale, (v) => { st.scale = Math.max(0.1, Math.min(16, v)); }, 0.1, 16, '×'),
    num('Padding', () => st.pad, (v) => { st.pad = Math.max(0, Math.min(64, Math.round(v))); }, 0, 64, ' px', true),
    num('Max width', () => st.maxW, (v) => { st.maxW = Math.max(16, Math.min(8192, Math.round(v))); }, 16, 8192, ' px', true),
  ];
  const check = (label: string, get: () => boolean, set: (v: boolean) => void) => { const i = h('input', { type: 'checkbox' }); i.checked = get(); i.onchange = () => { set(i.checked); build(); }; return h('label', { class: 'check' }, i, h('span', {}, label)); };
  const body = h('div', { class: 'ss' },
    h('div', { class: 'ss-form' }, ...fields,
      check('Power-of-two size', () => st.pow2, (v) => { st.pow2 = v; }),
      check('Edge bleed (no dark halos when scaled)', () => st.bleed, (v) => { st.bleed = v; })),
    h('div', { class: 'ss-stage' }, preview),
    info,
    h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: () => { if (last) void navigator.clipboard?.writeText(last.lua).then(() => toast('Lua module copied')); } }, 'Copy Lua'),
      h('button', { class: 'btn primary', onclick: () => void save() }, 'Save PNG + Lua…')));
  modal('Sprite Sheet (Roblox)', body, { wide: true });
  build();
}
