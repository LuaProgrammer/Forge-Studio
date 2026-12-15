// Image mode of the color selector: choose a picture (Browse, drop it on the pop-up, or paste it), lay it in with
// Fill / Fit / Crop / Tile, crop it right in the pop-up with Photoshop-style handles, and adjust it with sliders.
import type { ImageFx, ImagePaint } from '@forge/drawing/model/types';
import { loadedImage, onPaintReady } from '@forge/drawing/renderer/paint';
import { FX_SPECS } from '@forge/drawing/paint/imagefx';
import { uid } from '@forge/drawing/model/factory';
import { h, svgIcon, toast } from '../../dom';
import { ICONS } from '../../icons';
import { Dropdown } from '@forge/controls/dropdown';
import { NumberBox } from '@forge/controls/numbox';
import { Slider } from '@forge/controls/slider';
import { PREFS } from '../../prefs';
import type { PaintHost } from '../painthost';

const MODES: [ImagePaint['mode'], string][] = [['fill', 'Fill'], ['fit', 'Fit'], ['crop', 'Crop'], ['tile', 'Tile']];
const FULL = { x: 0, y: 0, w: 1, h: 1 };

/** A small preview (≤ 64 px) of a picture, for swatches and color boxes. */
function thumbOf(img: HTMLImageElement): string {
  const k = 64 / Math.max(img.naturalWidth, img.naturalHeight, 1);
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.naturalWidth * k)), height: Math.max(1, Math.round(img.naturalHeight * k)) });
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  try { return c.toDataURL('image/png'); } catch { return ''; }
}
const readFile = (f: Blob) => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(f); });

export class ImageBody {
  readonly el: HTMLDivElement;
  private host: PaintHost;
  private mode: Dropdown;
  private scale: NumberBox;
  private stage: HTMLElement; private cv: HTMLCanvasElement; private cropBox: HTMLElement;
  private sliders: Slider[] = [];
  private drop: HTMLElement;
  private offReady: () => void;
  /** Where the picture sits in the stage (px), for the crop handles. */
  private fit = { x: 0, y: 0, w: 1, h: 1 };

  constructor(host: PaintHost) {
    this.host = host;
    this.mode = new Dropdown({ options: MODES.map(([v, l]) => ({ value: v, label: l })), value: this.p()?.mode ?? 'fill', cls: 'cim-mode', title: 'How the picture fills the object', onChange: (v) => this.patch({ mode: v as ImagePaint['mode'] }, true) });
    this.scale = new NumberBox({ icon: 'scaleT', title: 'Tile size (percent of the picture)', suffix: '%', decimals: 0, min: 1, max: 5000, prop: null, reset: 100, get: () => this.p()?.scale ?? 100, set: (v, f) => this.patch({ scale: v }, f) });
    const browse = () => { const inp = h('input', { type: 'file', accept: 'image/*' }); inp.onchange = () => { const f = inp.files?.[0]; if (f) void this.load(f); }; inp.click(); };
    const paste = async () => {
      try {
        const items = await navigator.clipboard.read();
        for (const it of items) { const t = it.types.find((x) => x.startsWith('image/')); if (t) { await this.load(await it.getType(t), 'Pasted image'); return; } }
        toast('There is no picture on the clipboard');
      } catch { toast('Press Ctrl+V while the pop-up is open to paste a picture'); }
    };
    const replace = h('button', { class: 'icon-btn small', title: 'Choose another picture…', onclick: browse }, svgIcon(ICONS.folder, 14));
    const pasteBtn = h('button', { class: 'icon-btn small', title: 'Paste a picture from the clipboard', onclick: paste }, svgIcon(ICONS.paste, 14));
    const reset = h('button', { class: 'icon-btn small', title: 'Undo the crop (whole picture)', onclick: () => this.patch({ crop: { ...FULL } }, true) }, svgIcon(ICONS.crop, 14));
    this.cv = h('canvas', { class: 'cim-cv' });
    this.cropBox = h('div', { class: 'cim-crop' }, h('div', { class: 'cim-thirds' }), ...['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((k) => h('i', { class: `cim-h cim-${k}`, 'data-h': k })));
    this.stage = h('div', { class: 'cim-stage', style: { height: `${PREFS.colorCropHeight ?? 150}px` }, title: 'Drag the frame or its handles to crop · Shift keeps the shape · double-click: whole picture' }, this.cv, this.cropBox);
    this.drop = h('div', { class: 'cim-drop' }, svgIcon(ICONS.image, 28), h('p', {}, 'Drop a picture here or paste it (Ctrl+V)'), h('button', { class: 'btn small', onclick: browse }, 'Browse…'));
    const groups: Record<string, string> = { light: 'Light', color: 'Color', fun: 'Effects' };
    const fx: HTMLElement[] = [];
    for (const g of Object.keys(groups)) {
      fx.push(h('div', { class: 'cs-head' }, h('span', {}, groups[g])));
      for (const sp of FX_SPECS.filter((x) => x.group === g)) {
        const sl = new Slider({ integer: true, label: sp.label, min: sp.min, max: sp.max, def: 0, hardMax: sp.max, compact: true, prop: null, get: () => this.p()?.fx[sp.key] ?? 0, set: (v, f) => this.setFx(sp.key, v, f) });
        this.sliders.push(sl);
        fx.push(sl.el);
      }
    }
    const resetFx = h('button', { class: 'icon-btn small', title: 'Reset adjustments', onclick: () => this.patch({ fx: {} }, true) }, svgIcon(ICONS.undo, 13));
    // The adjustments scroll in a frame, like the gradient's stops list, so the pop-up stays short.
    const fxList = h('div', { class: 'cim-fx cg-list' }, ...fx);
    fxList.style.maxHeight = `${PREFS.colorStopsHeight ?? 136}px`;
    this.el = h('div', { class: 'cim' },
      this.drop,
      h('div', { class: 'cim-body' },
        h('div', { class: 'cim-top' }, this.mode.el, this.scale.el, h('span', { class: 'spacer' }), reset, pasteBtn, replace),
        this.stage,
        h('div', { class: 'cs-head' }, h('span', {}, 'Adjustments'), resetFx),
        fxList));
    // Drop or paste a picture anywhere on the pop-up.
    this.el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); this.el.classList.add('dropping'); } });
    this.el.addEventListener('dragleave', () => this.el.classList.remove('dropping'));
    this.el.addEventListener('drop', (e) => { e.preventDefault(); this.el.classList.remove('dropping'); const f = [...(e.dataTransfer?.files ?? [])].find((x) => x.type.startsWith('image/')); if (f) void this.load(f); });
    this.onPaste = (e: ClipboardEvent) => {
      if (!this.el.isConnected || !this.el.offsetParent) return;
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
      if (!f || (e.target as HTMLElement)?.closest?.('input, textarea')) return;
      e.preventDefault(); e.stopImmediatePropagation(); void this.load(f, 'Pasted image');
    };
    document.addEventListener('paste', this.onPaste, true);
    this.cropEvents();
    this.offReady = onPaintReady(() => this.draw());
    this.sync();
  }
  private onPaste: (e: ClipboardEvent) => void;
  destroy() { this.offReady(); document.removeEventListener('paste', this.onPaste, true); }

  private p(): ImagePaint | null { const p = this.host.get(); return p.type === 'image' ? p : null; }
  private patch(x: Partial<ImagePaint>, f: boolean) { const p = this.p(); if (p) { this.host.set({ ...p, ...x }, f); this.sync(); } }
  private setFx(k: keyof ImageFx, v: number, f: boolean) { const p = this.p(); if (!p) return; const fx = { ...p.fx, [k]: v }; if (!v) delete fx[k]; this.host.set({ ...p, fx }, f); this.draw(); }

  /** Put a picture in the document's assets and make it the fill (keeping the mode and adjustments). */
  async load(f: Blob, name?: string) {
    const ed = this.host.ed;
    if (!ed) { toast('Pictures need an open document'); return; }
    const url = await readFile(f);
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; }).catch(() => null);
    if (!img) { toast('That file is not a picture this browser can open', 'error'); return; }
    const asset = uid('img');
    ed.store.doc.assets[asset] = url;
    const cur = this.p();
    this.host.set({ type: 'image', asset, thumb: thumbOf(img), name: name ?? ((f as File).name?.replace(/\.[^.]+$/, '') || 'Image'), mode: cur?.mode ?? 'fill', crop: { ...FULL }, fx: cur?.fx ?? {}, scale: cur?.scale ?? 100, ...(cur?.opacity !== undefined ? { opacity: cur.opacity } : {}) }, true);
    this.sync();
  }

  private src() { const p = this.p(); return p ? this.host.ed?.store.doc.assets[p.asset] ?? '' : ''; }
  /** The whole picture in the stage, the crop frame over it. */
  private draw() {
    const p = this.p(), src = this.src();
    const img = src ? loadedImage(src) : null;
    const W = this.stage.clientWidth || 220, H = PREFS.colorCropHeight ?? 150;
    const dpr = window.devicePixelRatio || 1;
    this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr);
    this.cv.style.width = `${W}px`; this.cv.style.height = `${H}px`;
    const ctx = this.cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!p || !img) { this.cropBox.hidden = true; return; }
    const k = Math.min((W - 16) / img.naturalWidth, (H - 16) / img.naturalHeight);
    const w = img.naturalWidth * k, hh = img.naturalHeight * k, x = (W - w) / 2, y = (H - hh) / 2;
    this.fit = { x, y, w, h: hh };
    const fx = p.fx;
    // A quick preview of the adjustments through CSS filters (exact ones are on the canvas object).
    const f: string[] = [];
    if (fx.exposure) f.push(`brightness(${2 ** ((fx.exposure ?? 0) / 50)})`);
    if (fx.contrast) f.push(`contrast(${1 + (fx.contrast ?? 0) / 100})`);
    if (fx.saturation) f.push(`saturate(${1 + (fx.saturation ?? 0) / 100})`);
    if (fx.hue) f.push(`hue-rotate(${fx.hue}deg)`);
    if (fx.grayscale) f.push(`grayscale(${fx.grayscale / 100})`);
    if (fx.sepia) f.push(`sepia(${fx.sepia / 100})`);
    if (fx.invert) f.push(`invert(${fx.invert / 100})`);
    if (fx.blur) f.push(`blur(${(fx.blur / 100) * 4}px)`);
    ctx.filter = f.join(' ') || 'none';
    ctx.drawImage(img, x, y, w, hh);
    ctx.filter = 'none';
    const c = p.crop;
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.beginPath(); ctx.rect(x, y, w, hh); ctx.rect(x + c.x * w, y + c.y * hh, c.w * w, c.h * hh); ctx.fill('evenodd');
    this.cropBox.hidden = false;
    Object.assign(this.cropBox.style, { left: `${x + c.x * w}px`, top: `${y + c.y * hh}px`, width: `${c.w * w}px`, height: `${c.h * hh}px` });
  }

  private cropEvents() {
    this.stage.addEventListener('dblclick', () => this.patch({ crop: { ...FULL } }, true));
    this.stage.addEventListener('pointerdown', (e) => {
      const p = this.p(); if (!p || e.button !== 0) return;
      const t = e.target as HTMLElement, handle = t.dataset.h ?? (t.closest('.cim-crop') ? 'move' : null);
      if (!handle) return;
      e.preventDefault();
      this.stage.setPointerCapture(e.pointerId);
      this.stage.classList.add('cropping');
      const c0 = { ...p.crop }, x0 = e.clientX, y0 = e.clientY, F = this.fit, aspect = c0.w / (c0.h || 1);
      const min = 0.02;
      const mv = (ev: PointerEvent) => {
        const dx = (ev.clientX - x0) / F.w, dy = (ev.clientY - y0) / F.h;
        let { x, y, w, h: hh } = c0;
        if (handle === 'move') { x = Math.min(1 - w, Math.max(0, x + dx)); y = Math.min(1 - hh, Math.max(0, y + dy)); }
        else {
          let l = x, r = x + w, tp = y, b = y + hh;
          if (handle.includes('w')) l = Math.min(r - min, Math.max(0, l + dx));
          if (handle.includes('e')) r = Math.max(l + min, Math.min(1, r + dx));
          if (handle.includes('n')) tp = Math.min(b - min, Math.max(0, tp + dy));
          if (handle.includes('s')) b = Math.max(tp + min, Math.min(1, b + dy));
          if (ev.shiftKey) {
            // Keep the frame's shape (in picture pixels): follow the side that moved most.
            const img = loadedImage(this.src()); const ar = img ? aspect : aspect;
            if (handle.length === 2 || handle === 'e' || handle === 'w') { const nh = (r - l) / ar; if (handle.includes('n')) tp = b - nh; else b = tp + nh; }
            else { const nw = (b - tp) * ar; if (handle.includes('w')) l = r - nw; else r = l + nw; }
            l = Math.max(0, l); tp = Math.max(0, tp); r = Math.min(1, r); b = Math.min(1, b);
          }
          x = l; y = tp; w = r - l; hh = b - tp;
        }
        this.host.set({ ...this.p()!, crop: { x, y, w, h: hh } }, false);
        this.draw();
      };
      const up = () => { this.stage.removeEventListener('pointermove', mv); this.stage.removeEventListener('pointerup', up); this.stage.classList.remove('cropping'); const q = this.p(); if (q) this.host.set(q, true); };
      this.stage.addEventListener('pointermove', mv); this.stage.addEventListener('pointerup', up);
    });
  }

  sync() {
    const p = this.p();
    this.el.classList.toggle('has-img', !!p);
    if (!p) return;
    this.mode.value = p.mode;
    this.scale.el.hidden = p.mode !== 'tile';
    this.scale.sync();
    this.sliders.forEach((s) => s.sync());
    requestAnimationFrame(() => this.draw());
  }
}
