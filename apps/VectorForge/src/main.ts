// First: it puts the settings kept on disk in place before anything reads them.
import { native } from '@forge/desktop';
import { addFontFile } from './io/fonts';
import './styles.css';
import { App } from './ui/app';
import { IMAGE_FILLS } from '@forge/drawing/renderer/paint';
import { engine } from '@forge/drawing/geometry/boolean';
import { createNode } from '@forge/drawing/model/factory';

// VectorForge.exe keeps picture fills at up to 8192 px a side (a browser 2048), in up to an eighth of the computer's RAM.
const ram = native()?.info.system.ram;
if (ram) Object.assign(IMAGE_FILLS, { side: ram >= 8 * 2 ** 30 ? 8192 : 4096, pixels: Math.max(IMAGE_FILLS.pixels, ram / 8 / 4) });

const app = new App(document.getElementById('app')!);
(window as unknown as { vectorforge: App }).vectorforge = app;
/** Test / benchmark hooks. */
(window as unknown as { vfDev: unknown }).vfDev = { createNode, addFontFile, engine, pngExport: () => import('./io/png-export'), recents: () => import('./io/recents'), artboards: () => import('./core/artboards') };
// Preload lazy modules once idle so copy/export are instant later.
const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 300));
idle(() => { app.warmup(); });

// VectorForge.exe serves the app itself (the files are inside the exe), so it must never run from the offline cache:
// drop any worker and cache left by an older build.
const desktop = !!native();
if (desktop && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then(async (regs) => {
    if (!regs.length) return;
    await Promise.all(regs.map((r) => r.unregister()));
    if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
    location.reload();
  });
}
if (!desktop && 'serviceWorker' in navigator && import.meta.env.PROD && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('[VectorForge] SW registration failed', err));
  });
}
