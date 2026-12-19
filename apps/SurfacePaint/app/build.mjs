// Builds app/src into app/dist (one bundle + fonts + xatlas worker). Run: npm run build
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const watch = process.argv.includes('--watch');
mkdirSync('dist/fonts', { recursive: true });
mkdirSync('dist/vendor', { recursive: true });
// the brand (brand/brand.json, REBRAND.md): the title in index.html and the logo
const brand = JSON.parse(readFileSync('../brand/brand.json', 'utf8'));
mkdirSync('dist/brand', { recursive: true });
copyFileSync('../brand/' + brand.logo, 'dist/brand/' + brand.logo);
writeFileSync('dist/index.html', readFileSync('src/index.html', 'utf8').replace(/<title>[^<]*<\/title>/, `<title>${brand.name}</title>`)
  .replace(/href="\/app\/icons\/favicon\.svg"/, `href="/app/brand/${brand.logo}"`));
copyFileSync('node_modules/xatlasjs/dist/xatlas.js', 'dist/vendor/xatlas.js');
copyFileSync('node_modules/xatlasjs/dist/xatlas.wasm', 'dist/vendor/xatlas.wasm');
const fdir = 'node_modules/@fontsource/source-sans-3/files';
for (const f of readdirSync(fdir)) if (/latin-(400|600|700)-normal\.woff2$/.test(f) && !f.includes('ext')) copyFileSync(`${fdir}/${f}`, `dist/fonts/${f}`);
cpSync('src/icons', 'dist/icons', { recursive: true });

// thumbnails kept on disk are drawn again only when the code that draws them changes
const THUMB_SRC = ['src/gl/shaders.ts', 'src/gl/gpu.ts', 'src/library/fxthumbs.ts', 'src/library/previewmodels.ts', 'src/io/library.ts', 'src/layers/generators.ts', 'src/layers/contentfx.ts', 'src/layers/masks.ts', 'src/proc/engine.ts', 'src/proc/materials.ts', 'src/proc/stack.ts', 'src/proc/graph.ts', 'src/proc/simnodes.ts', 'src/proc/formula.ts', 'src/proc/splines.ts'];
const thumbVer = createHash('sha1').update(THUMB_SRC.map((f) => readFileSync(f)).join('\0')).digest('hex').slice(0, 12);
const opts = {
  define: { __THUMB_VER__: JSON.stringify(thumbVer), __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version), __APP_BUILT__: JSON.stringify(new Date().toISOString()) },
  entryPoints: { app: 'src/main.ts', styles: 'src/styles.css' },
  // text shaping (the shared drawing code) is VectorForge's: here text is drawn by the browser
  alias: { harfbuzzjs: './src/io/noshaping.ts' },
  bundle: true, outdir: 'dist', format: 'esm', target: 'es2022', sourcemap: watch, minify: !watch,
  // `file?raw` = the file's text (the AI prompt and example extensions; Vite's syntax, as in the other apps)
  plugins: [{ name: 'raw', setup(b) { b.onResolve({ filter: /\?raw$/ }, (a) => ({ path: join(a.resolveDir, a.path.slice(0, -4)), namespace: 'raw' })); b.onLoad({ filter: /.*/, namespace: 'raw' }, (a) => ({ contents: readFileSync(a.path, 'utf8'), loader: 'text' })); } }],
  loader: { '.glsl': 'text' }, external: ['fonts/*'], legalComments: 'linked', logLevel: 'info'
};
if (watch) { const ctx = await esbuild.context(opts); await ctx.watch(); }
else await esbuild.build(opts);
