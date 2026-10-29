// Turntable: the camera circles the model, and one full turn can be recorded as a video (MP4 where the browser can,
// otherwise WebM) of the 3D view, saved where exports go.
import { controls, frameHooks, afterRenderHooks } from './viewport';
import { view, requestRender } from './core';
import { renderer } from '../gl/gpu';
import { bus } from '../util';
import { toast } from '../ui/toast';

export const TT = { on: false, speed: 30, recording: false, turned: 0 };
(window as any).__tt = TT;
let lastNow = 0; let turned = 0; let rec: MediaRecorder | null = null; let chunks: Blob[] = []; let cap: HTMLCanvasElement | null = null; let ctx2: CanvasRenderingContext2D | null = null;
frameHooks.push((now) => {
  if (!TT.on || !controls) { lastNow = now; return; }
  const dt = Math.min(0.25, (now - (lastNow || now)) / 1000); lastNow = now;
  // OrbitControls.update(dt) turns by autoRotateSpeed × 2π/60 × dt radians: speed/6 gives TT.speed degrees per second
  controls.autoRotate = true; controls.autoRotateSpeed = TT.speed / 6;
  (controls as any).update(dt); controls.autoRotate = false;
  if (TT.recording) { turned += TT.speed * dt; TT.turned = turned; if (turned >= 360) stopRecording(); }
  requestRender();
});
afterRenderHooks.push(() => {
  if (!TT.recording || !cap || !ctx2) return;
  // copy the 3D view out of the WebGL canvas right after it was drawn
  const c = renderer.domElement; const r = view.rect3D(); const cr = c.getBoundingClientRect(); const k = c.width / cr.width;
  ctx2.drawImage(c, (r.left - cr.left) * k, (r.top - cr.top) * k, r.width * k, r.height * k, 0, 0, cap.width, cap.height);
});
export function toggleTurntable(on = !TT.on) { TT.on = on; if (!on && TT.recording) stopRecording(); bus.emit('turntable'); requestRender(); }
export function recordTurntable() {
  if (TT.recording) { stopRecording(); return; }
  const r = view.rect3D(); const c = renderer.domElement; const k = c.width / c.getBoundingClientRect().width;
  cap = document.createElement('canvas'); cap.width = Math.round(r.width * k) & ~1; cap.height = Math.round(r.height * k) & ~1; ctx2 = cap.getContext('2d');
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const type = types.find((t) => (window as any).MediaRecorder?.isTypeSupported?.(t));
  if (!type) { toast('This browser cannot record video.', 'bad'); return; }
  chunks = []; rec = new MediaRecorder(cap.captureStream(60), { mimeType: type, videoBitsPerSecond: 12_000_000 });
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = async () => {
    const blob = new Blob(chunks, { type: type.split(';')[0] }); const ext = type.includes('mp4') ? 'mp4' : 'webm';
    const { saveRecording } = await import('../io/export');
    await saveRecording(blob, ext);
  };
  turned = 0; TT.recording = true; TT.on = true; rec.start(250); bus.emit('turntable');
  toast('Recording one full turn…');
}
function stopRecording() { TT.recording = false; try { rec?.stop(); } catch { /* */ } rec = null; bus.emit('turntable'); }
