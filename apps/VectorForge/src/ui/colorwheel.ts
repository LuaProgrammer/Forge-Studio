// The color wheel (GTK / GIMP color triangle): drag the ring for the hue, inside the triangle for saturation and
// value. One component, used by the Color panel and by the Layers panel's tag color.
import { DEG } from '../core/math/matrix';
import { hsbToRgb, rgbToHsb } from './colormath';
import { h } from './dom';

export type RGB = [number, number, number];
/** What the wheel edits. `hue` and `sat` are kept by the host so a gray or black color doesn't lose them. */
export interface WheelHost {
  rgb(): RGB;
  put(rgb: RGB, final: boolean): void;
  hue: number;
  sat: number;
}

export class ColorWheel {
  readonly el: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private grab: 'ring' | 'tri' | null = null;

  constructor(private host: WheelHost, private size = 180) {
    this.el = h('canvas', { class: 'wheel', width: size, height: size });
    this.el.style.width = this.el.style.height = `${size}px`;
    this.ctx = this.el.getContext('2d')!;
    this.el.onpointerdown = (e) => { this.grab = null; this.el.setPointerCapture(e.pointerId); this.pick(e, false); this.el.onpointermove = (ev) => this.pick(ev, false); };
    this.el.onpointerup = (e) => { this.el.onpointermove = null; this.pick(e, true); this.grab = null; };
    this.draw();
  }

  private get R() { return this.size / 2; }
  private get RIN() { return this.R - Math.max(10, this.size * 0.09); }
  private get TR() { return this.RIN - 4; }

  /** Triangle corners: the pure hue points at the hue's angle, white and black follow at +120° and +240°. */
  private corners() {
    const a = this.host.hue * DEG, R = this.R, TR = this.TR;
    return [0, 1, 2].map((k) => ({ x: R + Math.cos(a + (k * 2 * Math.PI) / 3) * TR, y: R + Math.sin(a + (k * 2 * Math.PI) / 3) * TR }));
  }
  private bary(x: number, y: number) {
    const [A, B, C] = this.corners();
    const d = (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y);
    const u = ((B.y - C.y) * (x - C.x) + (C.x - B.x) * (y - C.y)) / d, v = ((C.y - A.y) * (x - C.x) + (A.x - C.x) * (y - C.y)) / d;
    return [u, v, 1 - u - v];
  }

  draw() {
    const W = this.size, R = this.R, RIN = this.RIN, wc = this.ctx, hue = this.host.hue;
    const img = wc.createImageData(W, W);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const dx = x - R + 0.5, dy = y - R + 0.5, dd = Math.hypot(dx, dy), i = (y * W + x) * 4;
      let rgb: number[] | null = null, al = 255;
      if (dd <= R && dd >= RIN) { rgb = hsbToRgb(((Math.atan2(dy, dx) / DEG) + 360) % 360, 100, 100); al = dd > R - 1 ? (R - dd) * 255 : dd < RIN + 1 ? (dd - RIN) * 255 : 255; }
      else {
        const [hu, wh, bk] = this.bary(x + 0.5, y + 0.5);
        if (hu >= -0.01 && wh >= -0.01 && bk >= -0.01) {
          const v = Math.max(0, Math.min(1, hu + wh)), sv = v > 1e-6 ? Math.max(0, Math.min(1, hu / v)) : 0;
          rgb = hsbToRgb(hue, sv * 100, v * 100);
        }
      }
      if (!rgb) continue;
      img.data[i] = rgb[0]; img.data[i + 1] = rgb[1]; img.data[i + 2] = rgb[2]; img.data[i + 3] = al;
    }
    wc.putImageData(img, 0, 0);
    const ring = (x: number, y: number) => { wc.beginPath(); wc.arc(x, y, 5, 0, Math.PI * 2); wc.lineWidth = 3; wc.strokeStyle = '#000'; wc.stroke(); wc.lineWidth = 1.5; wc.strokeStyle = '#fff'; wc.stroke(); };
    const a = hue * DEG, mid = (R + RIN) / 2;
    ring(R + Math.cos(a) * mid, R + Math.sin(a) * mid);
    const [, sN, vN] = rgbToHsb(...this.host.rgb()), s1 = (vN > 0.5 ? sN : this.host.sat) / 100, v1 = vN / 100;
    const [A, B, C] = this.corners(), wa = s1 * v1, wb = (1 - s1) * v1, wk = 1 - v1;
    ring(A.x * wa + B.x * wb + C.x * wk, A.y * wa + B.y * wb + C.y * wk);
  }

  private pick(e: PointerEvent, final: boolean) {
    const bb = this.el.getBoundingClientRect(), k = this.size / bb.width, R = this.R;
    const x = (e.clientX - bb.left) * k, y = (e.clientY - bb.top) * k;
    if (!this.grab) this.grab = Math.hypot(x - R, y - R) >= this.RIN - 2 ? 'ring' : 'tri';
    if (this.grab === 'ring') {
      this.host.hue = ((Math.atan2(y - R, x - R) / DEG) + 360) % 360;
      const [, sN, vN] = rgbToHsb(...this.host.rgb());
      this.host.put(hsbToRgb(this.host.hue, vN > 0.5 ? sN : this.host.sat, Math.max(vN, 1)), final);
    } else {
      let [hu, wh, bk] = this.bary(x, y);
      hu = Math.max(0, hu); wh = Math.max(0, wh); bk = Math.max(0, bk);
      const t = hu + wh + bk || 1; hu /= t; wh /= t;
      const v = hu + wh, sv = v > 1e-6 ? hu / v : this.host.sat / 100;
      this.host.sat = sv * 100;
      this.host.put(hsbToRgb(this.host.hue, sv * 100, v * 100), final);
    }
    this.draw();
  }
}

/** A standalone host for a single hex color (keeps hue/saturation across grays). */
export function hexHost(get: () => string, set: (hex: string, final: boolean) => void, toRgb: (hex: string) => RGB, toHex: (r: number, g: number, b: number) => string): WheelHost {
  const [h0, s0] = rgbToHsb(...toRgb(get()));
  return { hue: h0, sat: s0 || 70, rgb: () => toRgb(get()), put: (rgb, f) => set(toHex(rgb[0], rgb[1], rgb[2]), f) };
}
