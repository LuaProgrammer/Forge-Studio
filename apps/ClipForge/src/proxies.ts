// Proxies (spec step 9): for footage too heavy to play smoothly (4K, high frame rates, HEVC / AV1 / VP9 above full HD), a
// small copy is made in the background: 960 px wide H.264 with a key frame every half second, so it decodes quickly
// forwards and backwards. Source and Program use it while you edit when it is there; exports always read the original.
// Auto (the default) makes them for heavy files on their own, and for any file Program can't keep up with while
// playing; Off never makes or uses them. They are kept in a Proxies folder beside the project (or Videos › ClipForge
// Proxies before it is saved) in the desktop app, and in memory in a browser.
import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, StreamTarget, type InputVideoTrack } from 'mediabunny';
import { native } from '@forge/desktop';
import { pathSource, readerOf, sourceOf, type Media } from './media';
import { PREFS } from './prefs';

export type ProxyMode = 'auto' | 'off';
export const proxyMode = (): ProxyMode => (PREFS.proxies === 'off' ? 'off' : 'auto');
let rev = 0;
const heard = new Set<(m: Media) => void>();
/** What decides which pictures Program shows (the frame cache keeps pictures per state). */
export const proxyState = () => `${proxyMode()}${rev}`;
/** Called when a proxy is ready, gone, or being made (the Bin and Program follow). */
export function onProxy(f: (m: Media) => void) { heard.add(f); }
const tell = (m: Media) => { for (const f of heard) f(m); };

/** Whether a file is too heavy to play smoothly as it is. */
export function isHeavy(m: Media) {
  if (m.kind !== 'video' || !m.w || !m.h) return false;
  const px = m.w * m.h, fps = m.fps ?? 30, hard = /hevc|h265|hvc1|hev1|av01|av1|vp9|vp09/i.test(m.vcodec ?? '');
  return px > 2560 * 1440 || px * fps > 1920 * 1080 * 61 || (hard && px > 1920 * 1080);
}

// The proxies' own readers (one per media, kept while the project is open).
const tracks = new Map<string, { key: string; track: Promise<InputVideoTrack | null>; ready: InputVideoTrack | null }>();
const blobs = new Map<string, Blob>();
/** The proxy's video track to show while editing, when there is one and proxies are on (null: show the original). */
export function proxyTrack(m: Media): InputVideoTrack | null {
  if (proxyMode() === 'off') return null;
  const blob = blobs.get(m.id), key = m.proxy ?? (blob ? `blob${blob.size}` : '');
  if (!key) return null;
  let t = tracks.get(m.id);
  if (!t || t.key !== key) {
    const open = async () => {
      let source: InstanceType<typeof BlobSource> | ReturnType<typeof pathSource> | null = blob ? new BlobSource(blob) : null;
      if (!source && m.proxy && native()) { const st = await native()!.filesystem.getStats(m.proxy).catch(() => null); if (!st) { delete m.proxy; tell(m); return null; } source = pathSource(m.proxy, st.size); }
      if (!source) return null;
      const v = await new Input({ source, formats: ALL_FORMATS }).getPrimaryVideoTrack().catch(() => null);
      if (v && !(await v.canDecode().catch(() => false))) return null;
      return v;
    };
    const entry = { key, track: open(), ready: null as InputVideoTrack | null };
    tracks.set(m.id, entry);
    void entry.track.then((v) => { if (tracks.get(m.id) === entry) { entry.ready = v; rev++; tell(m); } });
    t = entry;
  }
  return t.ready;
}
export const hasProxy = (m: Media) => !!(m.proxy || blobs.has(m.id));

// ── making them, one at a time
const queue: Media[] = [];
let busy = false, folderOf: () => Promise<string | null> = async () => null;
/** Where proxies go in the desktop app (main.ts: Proxies beside the project, else Videos › ClipForge Proxies). */
export function setProxyFolder(f: () => Promise<string | null>) { folderOf = f; }
/** Make a proxy for `m` (queued; nothing happens if it has one or is being made). */
export function makeProxy(m: Media) {
  if (m.kind !== 'video' || hasProxy(m) || queue.includes(m) || m.proxyProgress !== undefined || !m.ready || m.offline) return;
  queue.push(m); m.proxyProgress = 0; tell(m); void next();
}
/** Auto: heavy files get one as soon as they are read. */
export function autoProxy(m: Media) { if (proxyMode() === 'auto' && isHeavy(m)) makeProxy(m); }
/** Program couldn't keep up with these while playing: in Auto, they get proxies too. */
export function slowFiles(ms: Media[]) { if (proxyMode() === 'auto') for (const m of ms) makeProxy(m); }

async function next() {
  if (busy) return; const m = queue.shift(); if (!m) return;
  busy = true;
  // On the graphics card where it can; on the processor when the card's encoder won't take it.
  try { await build(m, 'prefer-hardware'); } catch { try { await build(m, 'no-preference'); } catch (e) { console.warn('proxy', m.name, e); } }
  finally { delete m.proxyProgress; busy = false; rev++; tell(m); void next(); }
}
async function build(m: Media, hw: 'prefer-hardware' | 'no-preference') {
  const source = sourceOf(m); if (!source || !readerOf(m)?.video) return;
  const input = new Input({ source, formats: ALL_FORMATS });
  const wide = (m.w ?? 16) >= (m.h ?? 9), w = wide ? 960 : Math.round((960 * (m.w ?? 9)) / (m.h ?? 16));
  const pw = w + (w & 1), ph = Math.max(2, Math.round((pw * (m.h ?? 9)) / (m.w ?? 16))); const h = ph + (ph & 1);
  const n = native(), dir = n ? await folderOf() : null;
  const path = dir ? `${dir}${dir.includes('\\') ? '\\' : '/'}${m.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _.-]+/gu, ' ')} ${m.id} proxy.mp4` : null;
  let target;
  if (path) {
    const fs = n!.filesystem; await fs.writeBinaryFile(path, new Uint8Array(0));
    target = new StreamTarget(new WritableStream({ write: async (c: { data: Uint8Array; position: number }) => { await fs.writeAt(path, c.position, c.data); } }), { chunked: true, chunkSize: 4 << 20 });
  } else target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: path ? false : 'in-memory' }), target });
  const conv = await Conversion.init({ input, output, video: { width: pw, height: h, fit: 'contain', codec: 'avc', bitrate: 3_000_000, keyFrameInterval: 0.5, forceTranscode: true, hardwareAcceleration: hw }, audio: { discard: true } });
  if (!conv.isValid) throw new Error(`can’t make a proxy: ${conv.discardedTracks.map((d) => d.reason).join(', ')}`);
  let last = 0;
  conv.onProgress = (p) => { m.proxyProgress = p; const now = performance.now(); if (now - last > 400) { last = now; tell(m); } };
  await conv.execute();
  if (path) m.proxy = path; else blobs.set(m.id, new Blob([(target as BufferTarget).buffer!], { type: 'video/mp4' }));
}
/** Forget a file's proxy (it is offline, relinked or changed). */
export function dropProxy(m: Media) { tracks.delete(m.id); blobs.delete(m.id); if (m.proxy) delete m.proxy; rev++; tell(m); }
