// Audio meters (spec step 8), like Premiere's beside the Timeline: how loud what plays is right now, left and right, in dB
// below the loudest a file can hold (0 dB). Green to −12, yellow to −6, red above; a thin line holds each side's peak for a
// moment; the light on top turns red when the sound went over 0 dB (it would distort in a file): click it to clear. Upright
// in a tall panel, across in a wide one. It reads the one bus Source and Program play through (audio.ts `levelsNow`).
import { h } from '@forge/controls/dom';
import { levelsNow } from '../audio';
import { earsIfAny } from '../clipview';

const FLOOR = -60, MARKS = [0, -6, -12, -18, -24, -36, -48];
const db = (v: number) => (v > 1e-6 ? 20 * Math.log10(v) : -120);

export function metersPanel(): { el: HTMLElement } {
  const cv = h('canvas', { class: 'mt-canvas', title: 'How loud the sound playing is, left and right (0 dB: the loudest a file holds without distorting)' }) as HTMLCanvasElement;
  const over = h('button', { type: 'button', class: 'mt-over', title: 'Lights red when the sound went over 0 dB (it would distort). Click to clear' }) as HTMLButtonElement;
  const el = h('div', { class: 'mt' }, over, cv);
  const hold = [FLOOR, FLOOR], holdAt = [0, 0], shown = [FLOOR, FLOOR];
  let clipped = false;
  over.onclick = () => { clipped = false; over.classList.remove('on'); };
  const frac = (d: number) => Math.max(0, Math.min(1, (d - FLOOR) / -FLOOR));
  const draw = () => {
    const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1, W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d')!, now = performance.now(), lv = levelsNow(earsIfAny());
    for (let i = 0; i < 2; i++) {
      const d = db(lv[i]);
      if (lv[i] >= 1) { clipped = true; over.classList.add('on'); }
      shown[i] = d > shown[i] ? d : Math.max(d, shown[i] - 0.9);          // falls about 50 dB a second
      if (d >= hold[i] || now - holdAt[i] > 1500) { hold[i] = Math.max(d, FLOOR); holdAt[i] = now; }
    }
    g.clearRect(0, 0, W, H);
    const across = W > H * 1.4, f = 10 * dpr;
    g.font = `${9 * dpr}px system-ui, sans-serif`; g.fillStyle = 'rgba(255,255,255,.45)'; g.textBaseline = 'middle'; g.textAlign = 'center';
    // Room for the dB numbers: under the bars when across, beside them when upright.
    const len = across ? W : H, gut = across ? 12 * dpr : 18 * dpr, bars = (across ? H : W) - gut, bw = Math.max(2, bars / 2 - 2 * dpr);
    for (const m of MARKS) { const p = frac(m) * len; across ? g.fillText(String(m), Math.min(W - f, Math.max(f, p)), H - gut / 2) : g.fillText(String(m), gut / 2, Math.min(H - 6 * dpr, Math.max(6 * dpr, H - p))); }
    for (let i = 0; i < 2; i++) {
      const off = (across ? 0 : gut) + i * (bw + 2 * dpr);
      const bar = (from: number, to: number, color: string) => { const a = frac(from) * len, b = frac(to) * len; if (b <= a) return; g.fillStyle = color; across ? g.fillRect(a, off, b - a, bw) : g.fillRect(off, H - b, bw, b - a); };
      bar(FLOOR, 0, 'rgba(255,255,255,.06)');
      bar(FLOOR, Math.min(shown[i], -12), '#3fb950'); bar(-12, Math.min(shown[i], -6), '#d6c23d'); bar(-6, Math.min(shown[i], 3), '#e5534b');
      if (hold[i] > FLOOR) { const p = frac(hold[i]) * len; g.fillStyle = hold[i] > -6 ? '#e5534b' : '#e8e8e8'; across ? g.fillRect(p - dpr, off, 2 * dpr, bw) : g.fillRect(off, H - p - dpr, bw, 2 * dpr); }
    }
    el.dataset.levels = shown.map((x) => x.toFixed(1)).join(',');
  };
  const loop = () => { if (el.isConnected && el.offsetParent) draw(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  return { el };
}
