// Builds MotionForge.html: the whole app (JS + CSS + icon) in one file that opens with a double-click,
// no server needed. Runs from file://, so there is no service worker and no desktop features there
// (files are opened and saved through the browser's pickers there); everything else works the same.
import { build } from 'vite';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BRAND } from './apply_brand.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'node_modules/.vf-single');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const res = await build({
  root, logLevel: 'warn', configFile: false, base: './',
  // The same version and build time Help › About shows in the exe (vite.config.ts isn't read here).
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __APP_BUILT__: JSON.stringify(new Date().toISOString()) },
  build: { outDir, emptyOutDir: true, write: false, target: 'es2022', assetsInlineLimit: 1e9, cssCodeSplit: false, modulePreload: false,
    rollupOptions: { output: { codeSplitting: false } } },
});
const out = (Array.isArray(res) ? res[0] : res).output;
const js = out.filter((o) => o.type === 'chunk').map((o) => o.code).join('\n');
const css = out.filter((o) => o.type === 'asset' && o.fileName.endsWith('.css')).map((o) => String(o.source)).join('\n');
const icon = 'data:image/svg+xml,' + encodeURIComponent(readFileSync(join(root, 'public/icons/favicon.svg'), 'utf8'));
const html = `<!doctype html>
<html lang="en" data-theme="dark" spellcheck="false" translate="no"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="${BRAND.themeColor}"><title>${BRAND.name}</title><link rel="icon" href="${icon}">
<style>${css}</style></head>
<body><div id="app"></div>
<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>
</body></html>
`;
writeFileSync(join(root, `${BRAND.name}.html`), html);
rmSync(outDir, { recursive: true, force: true });
console.log(`${BRAND.name}.html written (${(html.length / 1024).toFixed(0)} KB)`);
