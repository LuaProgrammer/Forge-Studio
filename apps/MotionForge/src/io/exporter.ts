import { commit } from '../core/history';
import { P } from '../core/model/project';
import { canvasBlob, h, safeName } from '../core/util';
import { KINDS, canPickFolders, pickFolder, saveFile, type FileKind, type Folder } from './files';
import { blobBytes, makeZip } from '../engine/zip';
import { renderFrameCanvas } from '../render/draw';
import { holdOf, luaClips } from '../sheet/frame-plan';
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
  async sequence(kind) {
    const frameList = Sheet.exportList(); if (!frameList?.length) return toast('No frames to export');
    // A held frame is written once per tick, so the sequence lasts as long as the animation does.
    const cfg = Sheet.cfg(), list = frameList.flatMap((f) => Array<number>(holdOf(cfg, f)).fill(f));
    const [fw, fh] = this.seqSize(), base = safeName(P.name), pad = Math.max(4, String(list.length).length);
    let dir: Folder | null = null;
    if (kind === 'folder') { dir = await pickFolder('Save the PNG sequence into'); if (!dir) return; }
    const pr = this.progress('Exporting PNG sequence'), files: any[] = [], blobs = new Map<number, Blob>();
    try {
      for (let i = 0; i < list.length; i++) {
        let b = blobs.get(list[i]); if (!b) { b = await canvasBlob(Sheet.frameImage(list[i], fw, fh)) as Blob; blobs.set(list[i], b); if (blobs.size > 8) blobs.delete(blobs.keys().next().value as number); }
        const name = `${base}_${String(i + 1).padStart(pad, '0')}.png`;
        if (dir) await dir.write(name, b);
        else files.push({ name, data: await blobBytes(b) });
        pr.set(i + 1, list.length, `Frame ${i + 1} of ${list.length}`);
        if (i % 4 === 0) await new Promise(r => setTimeout(r, 0));
      }
      pr.close();
      if (dir) toast(`Saved ${list.length} PNGs to “${dir.name}”`);
      else await this.save(makeZip(files), `${base}_${fw}x${fh}_png_sequence.zip`, KINDS.zip, `Exported ${list.length} PNGs`);
    } catch (e) { pr.close(); console.error(e); toast('Export failed: ' + (e as Error).message, 3000); }
  },
  /** Ask where, write, and say so. */
  async save(blob: Blob, name: string, kind: FileKind, done = '') {
    try {
      const saved = await saveFile('Export', name, blob, kind);
      if (saved) toast(done ? `${done} — ${saved}` : `Saved ${saved}`);
    } catch (e) { console.error(e); toast('Export failed: ' + (e as Error).message, 3000); }
  },
  async sheets() {
    const only = Sheet.exportList(); if (!only?.length) return toast('Nothing to export');
    const sh = Sheet.renderSheets(Sheet.layout(only)); // the picked cells and the order are for the file; the sheet on screen stays as it is
    const base = safeName(P.name);
    if (sh.length === 1) await this.save(await canvasBlob(sh[0]) as Blob, `${base}_sheet_${sh[0].width}x${sh[0].height}.png`, KINDS.png);
    else { const files: any[] = []; for (let i = 0; i < sh.length; i++) files.push({ name: `${base}_sheet${i + 1}.png`, data: await blobBytes(await canvasBlob(sh[i]) as Blob) }); await this.save(makeZip(files), `${base}_sheets.zip`, KINDS.zip, `${sh.length} sheets in a zip`); }
  },
  async frame() { const c = renderFrameCanvas(S.t); await this.save(await canvasBlob(c) as Blob, `${safeName(P.name)}_frame${fr(S.t)}.png`, KINDS.png); },
  lua() {
    const p = Sheet.layout(Sheet.exportList() ?? undefined), s = Sheet.cfg(), n = p.frames.length, base = safeName(P.name);
    const fps = s.source === 'seq' ? P.fps : Math.round(n / Math.max(1e-6, p.all.length * s.step / P.fps) * 100) / 100;
    if (p.mode === 'flipbook') {
      return `-- ${P.name} — particle flipbook (made with MotionForge)
-- 1) Upload ${base}_sheet_${p.W}x${p.H}.png to Roblox and paste the asset id below.
-- 2) Put this Script inside a ParticleEmitter (or set the properties by hand).
local emitter = script.Parent

emitter.Texture = "rbxassetid://0" -- <- your asset id
emitter.FlipbookLayout = Enum.ParticleFlipbookLayout.Grid${p.g}x${p.g}
emitter.FlipbookMode = Enum.ParticleFlipbookMode.Loop -- or OneShot (plays once over each particle's lifetime), PingPong, Random
emitter.FlipbookFramerate = NumberRange.new(${fps})
emitter.FlipbookStartRandom = false
`;
    }
    const sheets = p.sheets.map((_, i) => `\t\t"rbxassetid://0", -- ${p.sheets.length > 1 ? `${base}_sheet${i + 1}.png` : `${base}_sheet_${p.W}x${p.H}.png`}`).join('\n');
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
-- 1) Upload the sheet PNG${p.sheets.length > 1 ? 's' : ''} to Roblox and paste the asset id${p.sheets.length > 1 ? 's' : ''} below.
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
  luaDialog() {
    const code = this.lua(), pre = h('pre', { class: 'code' }, code);
    Dialog.open({
      title: 'Roblox Lua', width: 640, body: h('div', null, h('div', { class: 'unit', style: 'margin-bottom:6px' }, 'Paste your uploaded asset id(s) where it says rbxassetid://0.'), pre),
      buttons: [{ label: 'Save .lua…', action: () => { void this.save(new Blob([code], { type: 'text/plain' }), safeName(P.name) + '.lua', KINDS.lua); return false; } }, { label: 'Copy', primary: true, action: () => { writeClipboard(code).then(() => toast('Copied')).catch(() => toast('Copy failed — select the text instead')); return false; } }, { label: 'Close' }]
    });
  },
  seqDialog() {
    const s = Sheet.cfg(), F = frames();
    const st = numInput({ value: s.start, min: 0, max: F - 1, int: true, width: 54, dec: 0 }), en = numInput({ value: s.end, min: 0, max: F - 1, int: true, width: 54, dec: 0 }), stp = numInput({ value: s.step, min: 1, max: 60, int: true, width: 54, dec: 0 });
    const w = numInput({ value: s.fw, min: 1, max: 4096, int: true, width: 54, dec: 0 }), hh = numInput({ value: s.fh, min: 1, max: 4096, int: true, width: 54, dec: 0 });
    w.addEventListener('change', () => { hh.value = String(Math.max(1, Math.round(+w.value * P.h / P.w))); }); hh.addEventListener('change', () => { w.value = String(Math.max(1, Math.round(+hh.value * P.w / P.h))); });
    const apply = () => { Object.assign(s, { source: 'comp', layout: s.layout, start: Math.min(+st.value, +en.value), end: Math.max(+st.value, +en.value), step: +stp.value, fw: +w.value, fh: +hh.value }); if (s.layout === 'flipbook') s.layout = 'grid'; commit('Export settings'); };
    const btns: DialogButton[] = [{ label: 'Cancel' }];
    if (canPickFolders()) btns.push({ label: 'Save to folder…', action: () => { apply(); setTimeout(() => this.sequence('folder'), 50); } });
    btns.push({ label: 'Save as .zip…', primary: true, action: () => { apply(); setTimeout(() => this.sequence('zip'), 50); } });
    Dialog.open({ title: 'Export PNG sequence', width: 400, body: h('div', null, frow('Frames', st, h('span', { class: 'unit' }, 'to'), en), frow('Every', stp, h('span', { class: 'unit' }, 'frame(s)')), frow('Size', w, h('span', { class: 'unit' }, '×'), hh, h('span', { class: 'unit' }, 'px')), h('div', { class: 'unit', style: 'margin-top:4px' }, 'Files are named name_0001.png, name_0002.png … so they sort correctly.')), buttons: btns });
  },
};
