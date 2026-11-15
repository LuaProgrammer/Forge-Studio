import './styles.css';
import { App } from './ui/app';

const app = new App(document.getElementById('app')!);
(window as unknown as { vectorforge: App }).vectorforge = app;
// Preload lazy modules once idle so copy/export are instant later.
const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 300));
idle(() => { app.warmup(); });

if ('serviceWorker' in navigator && import.meta.env.PROD && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('[VectorForge] SW registration failed', err));
  });
}
