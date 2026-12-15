import { addFontFile } from './io/fonts';
import './styles.css';
import { App } from './ui/app';
import { createNode } from './core/model/factory';

const app = new App(document.getElementById('app')!);
(window as unknown as { vectorforge: App }).vectorforge = app;
/** Test / benchmark hooks. */
(window as unknown as { vfDev: unknown }).vfDev = { createNode, addFontFile };
// Preload lazy modules once idle so copy/export are instant later.
const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 300));
idle(() => { app.warmup(); });

// VectorForge.exe serves the app itself (files are inside the exe) and injects a new connection token into the page on
// every launch, so it must never run from the offline cache: drop any worker and cache left by an older build.
const desktop = location.hostname === '127.0.0.1' && location.port === '37421';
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
