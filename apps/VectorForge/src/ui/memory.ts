// The status bar's Memory item: what kind of memory it is, and where it goes. Browsers only report the script heap
// (RAM) exactly; the canvas buffer and the pictures are worked out from their sizes, and graphics memory (VRAM) is not
// reported to web pages at all, so it is named in the tooltip but never shown as a number.
import type { Editor } from '../core/editor';

export interface MemoryInput {
  /** Script heap (Chromium's performance.memory): used, reserved by the browser, and the most it may grow to. */
  heap?: { used: number; total: number; limit: number };
  /** Pixels of the drawing canvas (device pixels) and how many canvases of that size are alive (drawing + scratch). */
  canvas: { w: number; h: number; dpr: number; layers: number };
  /** Pictures embedded in the document (bytes as stored) and decoded for drawing. */
  assets: { stored: number; decoded: number; count: number };
  undoSteps: number;
  /** navigator.deviceMemory (GB, rounded down to a power of two and capped at 8 by the browser). */
  deviceGB?: number;
  /** The graphics adapter's name, when the browser tells it. */
  gpu?: string;
}

const MB = 1048576;
export const fmtMB = (b: number) => (b >= 10 * MB ? `${Math.round(b / MB)}` : (b / MB).toFixed(1)) + ' MB';

/** The two texts: a short one for the bar and the full breakdown for its tooltip. */
export function describeMemory(m: MemoryInput): { text: string; title: string } {
  const canvasBytes = m.canvas.w * m.canvas.h * 4 * m.canvas.layers;
  const text = [m.heap ? `RAM ${fmtMB(m.heap.used)}` : '', `Canvas ${fmtMB(canvasBytes)}`].filter(Boolean).join(' · ');
  const lines = ['Memory used by this window (what the browser lets a page see)'];
  if (m.heap) lines.push(`RAM · script heap: ${fmtMB(m.heap.used)} in use of ${fmtMB(m.heap.total)} reserved (it may grow to ${fmtMB(m.heap.limit)}) — the document, undo history and everything the app holds`);
  else lines.push('RAM · script heap: this browser does not report it');
  lines.push(`RAM · pictures: ${fmtMB(m.assets.stored)} embedded in the document · ${fmtMB(m.assets.decoded)} decoded for drawing (${m.assets.count} picture${m.assets.count === 1 ? '' : 's'})`);
  lines.push(`Canvas buffer: ${fmtMB(canvasBytes)} (${m.canvas.w} × ${m.canvas.h} px, ${m.canvas.layers} layer${m.canvas.layers === 1 ? '' : 's'}) — an estimate; with hardware acceleration it sits in graphics memory (VRAM), otherwise in RAM`);
  lines.push(`Undo history: ${m.undoSteps} step${m.undoSteps === 1 ? '' : 's'}`);
  if (m.gpu) lines.push(`Graphics: ${m.gpu} — browsers do not report how much VRAM is in use`);
  if (m.deviceGB) lines.push(`This computer: about ${m.deviceGB >= 8 ? '8 GB or more' : `${m.deviceGB} GB`} of RAM (the browser rounds this)`);
  return { text, title: lines.join('\n') };
}

let gpuName: string | undefined | null = null;
/** The graphics adapter's name, asked once (a throwaway WebGL context; many browsers hide it). */
function gpu(): string | undefined {
  if (gpuName !== null) return gpuName;
  gpuName = undefined;
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    if (gl && ext) gpuName = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)).replace(/^ANGLE \((.*)\)$/, '$1');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* no WebGL */ }
  return gpuName;
}

/** Read the numbers from the browser and the editor. */
export function memoryOf(ed: Editor): { text: string; title: string } {
  const pm = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  const vp = ed.viewport, dpr = ed.dpr || 1, pics = ed.renderer.imageStats();
  const stored = Object.values(ed.store.doc.assets ?? {}).reduce((a, d) => a + (typeof d === 'string' ? d.length : 0), 0);
  return describeMemory({
    heap: pm ? { used: pm.usedJSHeapSize, total: pm.totalJSHeapSize, limit: pm.jsHeapSizeLimit } : undefined,
    canvas: { w: Math.round(vp.width * dpr), h: Math.round(vp.height * dpr), dpr, layers: 1 + (ed.sceneOpacity < 1 || ed.sceneSkip ? 1 : 0) },
    assets: { stored, decoded: pics.bytes, count: pics.count },
    undoSteps: ed.store.undoCount(),
    deviceGB: (navigator as unknown as { deviceMemory?: number }).deviceMemory,
    gpu: gpu(),
  });
}
