import { css, hsl2rgb, rgb2hsl } from '../core/color';
import { clamp } from '../core/util';
import { Prefs } from '../state/prefs';


export function checkerColors() { const c = Prefs.checker || [58, 58, 58, 1], [hh, s, l] = rgb2hsl(c[0], c[1], c[2]), l2 = l > 60 ? l - 12 : l + 7; return [css([c[0], c[1], c[2], 1]), css([...hsl2rgb(hh, s, clamp(l2, 0, 100)), 1])]; }
export function drawBackdrop(x, x0, y0, W, H, s = 8) {
  const [a, b] = checkerColors();
  x.save(); x.beginPath(); x.rect(x0, y0, W, H); x.clip();
  x.fillStyle = a; x.fillRect(x0, y0, W, H);
  x.fillStyle = b; const ox = Math.floor(x0), oy = Math.floor(y0); for (let yy = 0; yy * s < H + s; yy++) for (let xx = (yy % 2); xx * s < W + s; xx += 2) x.fillRect(ox + xx * s, oy + yy * s, s, s);
  x.restore();
}
