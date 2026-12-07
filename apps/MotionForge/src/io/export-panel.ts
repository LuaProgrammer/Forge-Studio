// The Export window: opened by the one Export button of the Sprite sheet panel. The sheet that is about to be written
// is shown big on the left (it follows the options as they change); on the right, what to export (all frames or the
// picked cells, forwards or backwards), the picture format, and which files to make: the sheet, the frames, the Roblox
// Lua, the atlas data. The settings are saved with the sheet settings, so the next export starts where this one ended.
import { commit } from '../core/history';
import { P } from '../core/model/project';
import { cx, fmtNum, h } from '../core/util';
import { Sheet, sheetBg } from '../sheet/sheet';
import { cssVar } from '../ui/theme';
import { checkField } from '../ui/components/check-field';
import { Dialog } from '../ui/components/dialog';
import { dd } from '../ui/components/dropdown-field';
import { numInput } from '../ui/components/number-input';
import { toast } from '../ui/components/toast';
import { Exporter } from './exporter';
import { canPickFolders } from './files';
import { IMG_BGS, IMG_FORMATS, encodeImage, imgBgColor, imgFormat, type ImgFmt } from './image-encode';

const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${fmtNum(n / 1024 / 1024, 2)} MB`);

export function openExportPanel() {
  const s = Sheet.cfg();
  let page = 0, sheets: HTMLCanvasElement[] = [], plan: any = null, sizeJob = 0, sizeTxt = '';
  const canvas = h('canvas', { class: 'xp-canvas' }) as HTMLCanvasElement;
  const info = h('div', { class: 'xp-info' }), pages = h('div', { class: 'xp-pages' }), empty = h('div', { class: 'xp-empty' });
  const view = h('div', { class: 'xp-view' }, info, h('div', { class: 'xp-stage' }, canvas, empty), pages);
  const opts = h('div', { class: 'xp-opts' });
  const body = h('div', { class: 'xp' }, view, opts);

  const set = (k: string, v: unknown, what: 'sheets' | 'draw' | 'ui' = 'ui') => { s[k] = v; commit('Export settings'); if (what === 'sheets') rebuild(); else refresh(); };
  const files = () => (s.expSheet ? 1 : 0) + (s.expFrames ? 1 : 0) + (s.expLua ? 1 : 0) + (s.expJson ? 1 : 0);

  /** The sheet(s) of what will be exported: the chosen frames, in the chosen order. */
  function rebuild() {
    const list = Sheet.exportList();
    if (list && list.length) { plan = Sheet.layout(list); sheets = Sheet.renderSheets(plan, Sheet.exportBackdrop()); } else { plan = null; sheets = []; }
    page = Math.min(page, Math.max(0, sheets.length - 1));
    refresh();
  }
  function refresh() { drawOptions(); draw(); sizeOf(); }

  function draw() {
    const d = devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight; if (!W || !H) return;
    canvas.width = Math.round(W * d); canvas.height = Math.round(H * d);
    const x = cx(canvas); x.setTransform(d, 0, 0, d, 0, 0); x.fillStyle = cssVar('paste'); x.fillRect(0, 0, W, H);
    const sh = sheets[page]; empty.textContent = sh ? '' : s.expSel && !Sheet.sel.size ? 'No cells are picked. Close this window, pick cells on the sheet (click, Ctrl+click, Shift+click), then export again.' : 'Nothing to export.';
    pages.replaceChildren(...(sheets.length > 1 ? [h('span', { class: 'unit' }, 'Sheet'), ...sheets.map((_, i) => h('div', { class: 'chip' + (i === page ? ' on' : ''), onclick: () => { page = i; draw(); sizeOf(); } }, String(i + 1)))] : []));
    if (!sh) { info.textContent = ''; return; }
    const z = Math.min((W - 40) / sh.width, (H - 40) / sh.height, 6), w = sh.width * z, hh = sh.height * z, ox = Math.round((W - w) / 2), oy = Math.round((H - hh) / 2);
    const bg = imgBgColor(s.expFmt, s.expBg);
    if (bg) { x.fillStyle = bg; x.fillRect(ox, oy, w, hh); } else sheetBg(x, ox, oy, w, hh, 10);
    x.imageSmoothingEnabled = z < 1; x.drawImage(sh, ox, oy, w, hh);
    x.strokeStyle = 'rgba(0,0,0,.65)'; x.strokeRect(ox - .5, oy - .5, w + 1, hh + 1);
    const f = imgFormat(s.expFmt), n = plan.frames.length;
    info.textContent = `${sheets.length > 1 ? `Sheet ${page + 1} of ${sheets.length} · ` : ''}${sh.width} × ${sh.height} px · ${n} frame${n === 1 ? '' : 's'}${s.expRev ? ' (last to first)' : ''} · ${f.label}${sizeTxt ? ' · ' + sizeTxt : ''}`;
  }
  /** What the shown sheet weighs in the chosen format (worked out a moment after the options stop changing). */
  function sizeOf() {
    const job = ++sizeJob, sh = sheets[page]; sizeTxt = '';
    if (!sh) return;
    setTimeout(async () => {
      if (job !== sizeJob) return;
      try { const b = await encodeImage(sh, s.expFmt as ImgFmt, s.expQ, imgBgColor(s.expFmt, s.expBg)); if (job === sizeJob) { sizeTxt = kb(b.size); draw(); } } catch { /* the format may not be available here */ }
    }, 250);
  }

  function drawOptions() {
    const row = (label: string, ...kids: unknown[]) => h('div', { class: 'xp-row' }, h('label', null, label), h('div', { class: 'xp-ctl' }, ...kids));
    const n = Sheet.sel.size, f = imgFormat(s.expFmt), list = Sheet.exportList(), count = list ? list.length : 0;
    const sec = (title: string, ...kids: unknown[]) => h('section', { class: 'xp-sec' }, h('h4', null, title), ...kids);
    opts.replaceChildren(
      sec('What',
        row('Frames', dd([['all', 'All frames'], ['sel', n ? `Picked cells (${n})` : 'Picked cells']], s.expSel ? 'sel' : 'all', (v) => set('expSel', v === 'sel', 'sheets'), { style: 'width:170px', title: 'Every frame on the sheet, or only the cells picked on it' })),
        row('Order', dd([['fwd', 'Forwards'], ['rev', 'Backwards']], s.expRev ? 'rev' : 'fwd', (v) => set('expRev', v === 'rev', 'sheets'), { style: 'width:170px', title: 'Backwards writes the frames last to first, in every file below' })),
        h('div', { class: 'okline' + (s.expSel && !n ? ' warn' : '') }, h('span', { class: 'b' }), h('span', null, s.expSel && !n ? 'No cells are picked.' : `${count} frame${count === 1 ? '' : 's'}${s.expRev ? ', last to first' : ''}.`))),
      sec('Picture',
        row('Format', dd(IMG_FORMATS.map((x) => [x.id, x.label]), s.expFmt, (v) => set('expFmt', v, 'sheets'), { style: 'width:170px' })),
        f.lossy ? row('Quality', numInput({ value: s.expQ, min: 1, max: 100, int: true, width: 56, dec: 0, onChange: (v) => set('expQ', v) }), h('span', { class: 'unit' }, '%')) : null,
        row('Background', dd(IMG_BGS.map((b) => [b[0], b[1]]), !f.alpha && s.expBg === 'none' ? 'white' : s.expBg, (v) => set('expBg', v, 'sheets'), { style: 'width:170px', title: 'What the pictures are drawn on. Transparent keeps the transparency (not possible in JPEG and BMP).' })),
        h('div', { class: 'unit xp-note' }, f.note),
        !P.bg && s.expBg === 'none' && f.alpha && P.layers.some((l) => l.blend && l.blend !== 'normal') ? h('div', { class: 'unit xp-note' }, 'Blend modes blend with what is behind them. On a transparent background only the layers underneath count; pick a background to blend with it.') : null),
      sec('Files',
        checkField({ label: 'Sprite sheet image' + (sheets.length > 1 ? ` (${sheets.length} sheets)` : ''), value: s.expSheet, onChange: (v) => set('expSheet', v) }),
        checkField({ label: `Every frame as its own image${count ? ` (${count} files)` : ''}`, title: 'name_0001, name_0002 … at the frame size of the sheet; held frames are written once per tick', value: s.expFrames, onChange: (v) => set('expFrames', v) }),
        h('div', { class: 'xp-inl' }, checkField({ label: 'Roblox Lua player', value: s.expLua, onChange: (v) => set('expLua', v) }), h('button', { class: 'btn sm', onclick: () => Exporter.luaDialog(() => openExportPanel()) }, 'View…')),
        checkField({ label: 'Atlas data (JSON): where every frame sits', title: 'For other engines: each frame’s sheet, position and size, its hold, and the clips', value: s.expJson, onChange: (v) => set('expJson', v) }),
        h('div', { class: 'unit xp-note' }, 'The frame size, padding and layout are set in the Sprite sheet panel.')));
    const go = dlg?.el.querySelector('.df .btn.primary'); if (go) go.textContent = files() > 1 || s.expFrames ? 'Save as .zip…' : 'Save…';
  }

  const run = (kind: 'zip' | 'folder') => () => { setTimeout(() => void Exporter.run(kind), 50); };
  const buttons = [{ label: 'Cancel' }, ...(canPickFolders() ? [{ label: 'Save to folder…', action: run('folder') }] : []), { label: 'Save…', primary: true, action: () => { if (!files()) { toast('Choose at least one file to export'); return false; } if (s.expSel && !Sheet.sel.size) { toast('Pick cells on the sheet first'); return false; } run('zip')(); } }];
  let dlg: ReturnType<typeof Dialog.open> | null = null;
  dlg = Dialog.open({ title: 'Export', body, buttons, width: Math.min(1080, Math.max(640, innerWidth - 80)) });
  dlg.el.classList.add('xp-dlg');
  rebuild();
  new ResizeObserver(() => draw()).observe(canvas);
  void P;
}
