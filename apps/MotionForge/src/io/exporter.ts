import { commit } from '../core/history';
import { P } from '@forge/motion/core/model/project';
import { canvasBlob, h, safeName } from '@forge/motion/core/util';
import { KINDS, canPickFolders, pickFolder, saveFile, type FileKind, type Folder } from './files';
import { blobBytes, makeZip } from '../engine/zip';
import { renderFrameCanvas } from '@forge/motion/render/draw';
import { clipCells, holdOf, luaClips } from '../sheet/frame-plan';
import { IMG_FORMATS, encodeImage, imgBgColor, imgFormat } from './image-encode';
import { Sheet } from '../sheet/sheet';
import { S, fr, frames } from '../state/app-state';
import { Dialog, frow, type DialogButton } from '../ui/components/dialog';
import { numInput } from '../ui/components/number-input';
import { toast } from '../ui/components/toast';
import { writeClipboard } from './clipboard';


/* ================= exporter ================= */
export const Exporter = {
  progress(title) {
    const bar = h('i'); const lbl = h('div', { class: 'unit' }, 'Starting…');
    const d = Dialog.open({ title, width: 360, body: h('div', null, lbl, h('div', { class: 'progress' }, bar)), buttons: [] });
    return { set(i: number, n: number, t?: string) { bar.style.width = (i / n * 100) + '%'; lbl.textContent = t || `${i} / ${n}`; }, close: () => d.close(null) };
  },
  seqSize() { const s = Sheet.cfg(), p = Sheet.layout(); return [p.fw, p.fh, s]; },
  /** Make every file the Export window has switched on, in the order of its settings. Null when there is nothing to write. */
  async collect(pr: { set(i: number, n: number, t?: string): void }): Promise<{ name: string; blob: Blob }[] | null> {
    const s = Sheet.cfg(), list = Sheet.exportList();
    if (!list?.length) { toast(s.expSel ? 'Pick cells on the sheet first' : 'No frames to export'); return null; }
    const fmt = imgFormat(s.expFmt), bg = imgBgColor(fmt.id, s.expBg), base = safeName(P.name), plan = Sheet.layout(list), out: { name: string; blob: Blob }[] = [];
    const pic = (c: HTMLCanvasElement) => encodeImage(c, fmt.id, s.expQ, bg);
    if (s.expSheet) {
      const sheets = Sheet.renderSheets(plan, Sheet.exportBackdrop());
      for (let i = 0; i < sheets.length; i++) { pr.set(i, sheets.length, `Sheet ${i + 1} of ${sheets.length}`); out.push({ name: sheets.length > 1 ? `${base}_sheet${i + 1}.${fmt.ext}` : `${base}_sheet_${sheets[0].width}x${sheets[0].height}.${fmt.ext}`, blob: await pic(sheets[i]) }); }
    }
    if (s.expFrames) {
      // A held frame is written once per tick, so the sequence lasts as long as the animation does.
      const seq = list.flatMap((f) => Array<number>(holdOf(s, f)).fill(f)), pad = Math.max(4, String(seq.length).length), blobs = new Map<number, Blob>();
      for (let i = 0; i < seq.length; i++) {
        let b = blobs.get(seq[i]); if (!b) { b = await pic(Sheet.frameImage(seq[i], plan.fw, plan.fh, Sheet.exportBackdrop())); blobs.set(seq[i], b); if (blobs.size > 8) blobs.delete(blobs.keys().next().value as number); }
        out.push({ name: `${base}_${String(i + 1).padStart(pad, '0')}.${fmt.ext}`, blob: b });
        pr.set(i + 1, seq.length, `Frame ${i + 1} of ${seq.length}`);
        if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
      }
    }
    if (s.expLua) out.push({ name: `${base}.lua`, blob: new Blob([this.lua(fmt.ext)], { type: 'text/plain' }) });
    if (s.expJson) out.push({ name: `${base}_atlas.json`, blob: new Blob([JSON.stringify(this.atlas(plan, fmt.ext), null, 2)], { type: 'application/json' }) });
    return out;
  },
  /** Where every frame is on the sheet(s), for engines that read their own atlas data. Cells are 0-based, in export order. */
  atlas(p: any, ext: string) {
    const s = Sheet.cfg(), base = safeName(P.name), n = p.frames.length;
    const fps = p.mode === 'flipbook' || s.source === 'seq' ? P.fps : P.fps / Math.max(1, s.step);
    const { lines: _l, names: _n } = luaClips(s.clips, p.frames); void _l; void _n;
    const clips: Record<string, { first: number; last: number; loop: boolean }> = {};
    for (const c of s.clips) { const r = clipCells(c, p.frames); if (r) clips[c.name] = { first: r[0], last: r[1], loop: c.loop }; }
    return {
      meta: { app: 'MotionForge', name: P.name, format: ext, order: s.expRev ? 'backward' : 'forward', fps: Math.round(fps * 100) / 100, frameCount: n, frameSize: { w: p.fw, h: p.fh }, cellSize: { w: p.cellW, h: p.cellH }, padding: s.pad, layout: p.mode,
        sheets: p.sheets.map((sh: any, i: number) => ({ file: p.sheets.length > 1 ? `${base}_sheet${i + 1}.${ext}` : `${base}_sheet_${p.W}x${p.H}.${ext}`, w: sh.w, h: sh.h })) },
      frames: p.frames.map((f: number, i: number) => {
        const si = Math.floor(i / p.perSheet), j = i % p.perSheet, col = j % p.cols, row = Math.floor(j / p.cols);
        return { cell: i, frame: f, sheet: si, x: Math.round(col * p.cellW + (p.cellW - p.fw) / 2), y: Math.round(row * p.cellH + (p.cellH - p.fh) / 2), w: p.fw, h: p.fh, hold: p.mode === 'flipbook' ? 1 : holdOf(s, f) };
      }),
      clips,
    };
  },
  /** Write what the Export window chose: one file as it is, several as a .zip, or all of them into a folder. */
  async run(kind: 'zip' | 'folder') {
    const s = Sheet.cfg();
    if (!(s.expSheet || s.expFrames || s.expLua || s.expJson)) return toast('Choose at least one file to export');
    if (s.expSel && !Sheet.sel.size) return toast('Pick cells on the sheet first');
    let dir: Folder | null = null;
    if (kind === 'folder') { dir = await pickFolder('Save the export into'); if (!dir) return; }
    const pr = this.progress('Exporting');
    try {
      const files = await this.collect(pr); pr.close(); if (!files) return;
      if (dir) { for (const f of files) await dir.write(f.name, f.blob); toast(`Saved ${files.length} file${files.length === 1 ? '' : 's'} to “${dir.name}”`); return; }
      if (files.length === 1) {
        const f = files[0], ext = f.name.split('.').pop() ?? '', img = IMG_FORMATS.find((x) => x.ext === ext);
        await this.save(f.blob, f.name, ext === 'lua' ? KINDS.lua : ext === 'json' ? KINDS.json : { name: `${img?.label ?? ext.toUpperCase()} image`, ext: [ext], mime: img?.mime ?? 'application/octet-stream' }, 'Exported');
        return;
      }
      const entries = []; for (const f of files) entries.push({ name: f.name, data: await blobBytes(f.blob) });
      await this.save(makeZip(entries), `${safeName(P.name)}_export.zip`, KINDS.zip, `${files.length} files in a zip`);
    } catch (e) { pr.close(); console.error(e); toast('Export failed: ' + (e as Error).message, 3000); }
  },
  /** Ask where, write, and say so. */
  async save(blob: Blob, name: string, kind: FileKind, done = '') {
    try {
      const saved = await saveFile('Export', name, blob, kind);
      if (saved) toast(done ? `${done} — ${saved}` : `Saved ${saved}`);
    } catch (e) { console.error(e); toast('Export failed: ' + (e as Error).message, 3000); }
  },
  async frame() { const c = renderFrameCanvas(S.t); await this.save(await canvasBlob(c) as Blob, `${safeName(P.name)}_frame${fr(S.t)}.png`, KINDS.png); },
  lua(ext = 'png') {
    const p = Sheet.layout(Sheet.exportList() ?? undefined), s = Sheet.cfg(), n = p.frames.length, base = safeName(P.name);
    const fps = s.source === 'seq' ? P.fps : Math.round(n / Math.max(1e-6, p.all.length * s.step / P.fps) * 100) / 100;
    if (p.mode === 'flipbook') {
      return `-- ${P.name} — particle flipbook (made with MotionForge)
-- 1) Upload ${base}_sheet_${p.W}x${p.H}.${ext} to Roblox and paste the asset id below.
-- 2) Put this Script inside a ParticleEmitter (or set the properties by hand).
local emitter = script.Parent

emitter.Texture = "rbxassetid://0" -- <- your asset id
emitter.FlipbookLayout = Enum.ParticleFlipbookLayout.Grid${p.g}x${p.g}
emitter.FlipbookMode = Enum.ParticleFlipbookMode.Loop -- or OneShot (plays once over each particle's lifetime), PingPong, Random
emitter.FlipbookFramerate = NumberRange.new(${fps})
emitter.FlipbookStartRandom = false
`;
    }
    const sheets = p.sheets.map((_, i) => `\t\t"rbxassetid://0", -- ${p.sheets.length > 1 ? `${base}_sheet${i + 1}.${ext}` : `${base}_sheet_${p.W}x${p.H}.${ext}`}`).join('\n');
    // Cells held longer than one tick (0-based cell = ticks), and the named clips with their 0-based first / last cell.
    const holds = p.frames.map((f, i) => [i, holdOf(s, f)] as const).filter(([, k]) => k > 1).map(([i, k]) => `[${i}] = ${k}`);
    const { lines: clipLines, names } = luaClips(s.clips, p.frames);
    const first = names.includes('idle') ? 'idle' : names[0], hasHover = names.includes('hover'), hasClick = names.includes('click');
    const back = first ? `play("${first}")` : 'play()';
    const buttons = hasHover || hasClick ? `
-- Hover and click clips need an ImageButton (any GuiButton).
if label:IsA("GuiButton") then
${hasHover ? `\tlabel.MouseEnter:Connect(function()\n\t\tplay("hover")\n\tend)\n\tlabel.MouseLeave:Connect(function()\n\t\t${back}\n\tend)\n` : ''}${hasClick ? `\tlabel.Activated:Connect(function()\n\t\tplay("click")\n\tend)\n` : ''}end
` : '';
    return `-- ${P.name} — sprite sheet player (made with MotionForge)
-- 1) Upload the sheet image${p.sheets.length > 1 ? 's' : ''} to Roblox and paste the asset id${p.sheets.length > 1 ? 's' : ''} below.
-- 2) Put this LocalScript inside an ImageLabel (or ImageButton).
local RunService = game:GetService("RunService")

local SHEET = {
\timages = {
${sheets}
\t},
\tframeSize = Vector2.new(${p.fw}, ${p.fh}),
\tcellSize = Vector2.new(${p.cellW}, ${p.cellH}), -- frame + padding
\tpadding = Vector2.new(${(p.cellW - p.fw) / 2}, ${(p.cellH - p.fh) / 2}),
\tcolumns = ${p.cols},
\tframesPerSheet = ${p.perSheet},
\tframeCount = ${n},
\tfps = ${fps},
\tloop = true,
\t-- Cells that last more than one tick: [cell] = ticks. Cells are 0-based.
\tholds = {${holds.length ? ' ' + holds.join(', ') + ' ' : ''}},
\t-- Named clips: first / last are 0-based cells (the comment gives the frame numbers on the sheet).
\tclips = {${clipLines.length ? '\n' + clipLines.join('\n') + '\n\t' : ''}},
}

local label = script.Parent
label.ScaleType = Enum.ScaleType.Stretch
-- label.ResampleMode = Enum.ResamplerMode.Pixelated -- uncomment for crisp pixel art

local function showFrame(i: number) -- i is 0-based
\tlocal sheet = i // SHEET.framesPerSheet
\tlocal j = i % SHEET.framesPerSheet
\tlocal col = j % SHEET.columns
\tlocal row = j // SHEET.columns
\tlabel.Image = SHEET.images[sheet + 1]
\tlabel.ImageRectSize = SHEET.frameSize
\tlabel.ImageRectOffset = Vector2.new(col * SHEET.cellSize.X, row * SHEET.cellSize.Y) + SHEET.padding
end

-- Option A: play the whole sheet, or a named clip, with play("name")
local ticks: { number } = {}
local looping = true
local after: string? = nil
local elapsed = 0

local function play(name: string?)
\tlocal clip = name and SHEET.clips[name]
\tif name and not clip then
\t\twarn("No clip called " .. name)
\t\treturn
\tend
\tlocal firstCell = clip and clip.first or 0
\tlocal lastCell = clip and clip.last or SHEET.frameCount - 1
\tticks = {}
\tfor cell = firstCell, lastCell do
\t\tfor _ = 1, SHEET.holds[cell] or 1 do
\t\t\ttable.insert(ticks, cell)
\t\tend
\tend
\tlooping = if clip then clip.loop else SHEET.loop
\tafter = clip and clip.after
\telapsed = 0
\tshowFrame(ticks[1])
end

RunService.RenderStepped:Connect(function(dt)
\tif #ticks == 0 then
\t\treturn
\tend
\telapsed += dt
\tlocal tick = math.floor(elapsed * SHEET.fps)
\tif looping then
\t\ttick %= #ticks
\telseif tick >= #ticks then
\t\tif after then
\t\t\tplay(after)
\t\t\treturn
\t\tend
\t\ttick = #ticks - 1
\tend
\tshowFrame(ticks[tick + 1])
end)

${back}
${buttons}
-- Option B: drive it from progress (loading bars, cooldowns, health…)
-- Remove the RenderStepped block above and call setProgress(0..1) instead.
local function setProgress(p: number)
\tlocal frame = math.floor(math.clamp(p, 0, 1) * (SHEET.frameCount - 1) + 0.5)
\tshowFrame(frame)
end
`;
  },
  luaDialog(back?: () => void) {
    const code = this.lua(imgFormat(Sheet.cfg().expFmt).ext), pre = h('pre', { class: 'code' }, code);
    Dialog.open({
      title: 'Roblox Lua', width: 640, body: h('div', null, h('div', { class: 'unit', style: 'margin-bottom:6px' }, 'Paste your uploaded asset id(s) where it says rbxassetid://0.'), pre),
      buttons: [{ label: 'Save .lua…', action: () => { void this.save(new Blob([code], { type: 'text/plain' }), safeName(P.name) + '.lua', KINDS.lua); return false; } }, { label: 'Copy', primary: true, action: () => { writeClipboard(code).then(() => toast('Copied')).catch(() => toast('Copy failed — select the text instead')); return false; } }, { label: 'Close' }], onClose: () => back?.()
    });
  },
};
