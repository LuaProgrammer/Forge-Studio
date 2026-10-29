// Builds app/src into app/dist (one bundle + fonts + xatlas worker). Run: npm run build
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs';

const watch = process.argv.includes('--watch');
mkdirSync('dist/fonts', { recursive: true });
mkdirSync('dist/vendor', { recursive: true });
copyFileSync('src/index.html', 'dist/index.html');
copyFileSync('node_modules/xatlasjs/dist/xatlas.js', 'dist/vendor/xatlas.js');
copyFileSync('node_modules/xatlasjs/dist/xatlas.wasm', 'dist/vendor/xatlas.wasm');
const fdir = 'node_modules/@fontsource/source-sans-3/files';
for (const f of readdirSync(fdir)) if (/latin-(400|600|700)-normal\.woff2$/.test(f) && !f.includes('ext')) copyFileSync(`${fdir}/${f}`, `dist/fonts/${f}`);
cpSync('src/icons', 'dist/icons', { recursive: true });

const opts = {
  entryPoints: { app: 'src/main.ts', styles: 'src/styles.css' },
  bundle: true, outdir: 'dist', format: 'esm', target: 'es2022', sourcemap: watch, minify: !watch,
  loader: { '.glsl': 'text' }, external: ['fonts/*'], legalComments: 'linked', logLevel: 'info'
};
if (watch) { const ctx = await esbuild.context(opts); await ctx.watch(); }
else await esbuild.build(opts);
