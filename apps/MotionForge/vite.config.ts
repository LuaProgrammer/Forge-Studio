import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/**
 * Generates `sw.js` after the bundle is written. The worker precaches every emitted
 * asset (hashed JS/CSS/WASM, icons, manifest) so the app cold-starts fully offline,
 * and versions its cache by a hash of the asset list so updates replace old caches.
 */
function serviceWorkerPlugin(): Plugin {
  return {
    name: 'motionforge-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const publicFiles = ['manifest.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon.svg', 'icons/file-256.png'];
      const precache = ['./', ...new Set([...files, ...publicFiles])].map((f) => (f === './' ? f : `./${f}`));
      let h = 2166136261;
      for (const ch of precache.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
      const version = (h >>> 0).toString(36);
      const source = `/* MotionForge service worker — generated at build time */
const CACHE = 'motionforge-${version}';
const PRECACHE = ${JSON.stringify(precache)};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('motionforge-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      // Pages opened by an older worker may hold a stale page: reload them once.
      .then(() => self.clients.matchAll({ type: 'window' })).then((cs) => cs.forEach((c) => c.navigate(c.url).catch(() => {})))
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // The page itself: network first (the desktop exe injects a fresh token into it every launch), cache when offline.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('./', copy)); } return res; }).catch(() => caches.match('./').then((hit) => hit || Response.error())));
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }))
  );
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version),
    // When this copy was built (local time), shown next to the version: tells two builds of one version apart.
    __APP_BUILT__: JSON.stringify(new Date().toISOString()),
  },
  // The code every app in the suite shares (packages/ in the repository).
  resolve: { alias: {
    '@forge/drawing': fileURLToPath(new URL('../../packages/drawing/src', import.meta.url)),
    '@forge/controls': fileURLToPath(new URL('../../packages/controls/src', import.meta.url)),
    '@forge/motion': fileURLToPath(new URL('../../packages/motion/src', import.meta.url)),
    '@forge/desktop': fileURLToPath(new URL('../../packages/desktop/web', import.meta.url)),
  } },
  plugins: [serviceWorkerPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 600,
  },
  server: {
    fs: { allow: ['.', '../../packages'] },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
} as Parameters<typeof defineConfig>[0]);
