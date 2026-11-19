// Builds VectorForge.exe (Windows): the PWA in dist/ inside a small native window (Neutralinojs + Microsoft
// WebView2, the same engine SurfacePaint's exe uses). The app is embedded in the exe, served on
// http://127.0.0.1:37421 so it's a real origin: service worker, OPFS autosave and localStorage all work and persist.
//   npm run exe        (builds dist/ first, then VectorForge.exe in the repo root)
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND } from './apply_brand.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' });
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

if (!process.argv.includes('--skip-web')) run('npx vite build');
if (!existsSync(join(root, 'bin/neutralino-win_x64.exe'))) run('npx neu update');

// Package with the web app embedded.
const cfgPath = join(root, 'neutralino.config.json');
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
cfg.version = pkg.version;
// neu writes these into the exe's version info; the window icon (a PNG) becomes the exe icon.
Object.assign(cfg, { applicationName: BRAND.name, description: BRAND.name, author: BRAND.name, copyright: '' });
writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
rmSync(join(root, 'desktop/out'), { recursive: true, force: true });
run('npx neu build --release --embed-resources');
const out = join(root, `desktop/out/${BRAND.name}/${BRAND.name}-win_x64.exe`);
if (!existsSync(out)) { console.error('Build did not produce', out); process.exit(1); }
copyFileSync(out, join(root, `${BRAND.name}.exe`));
console.log(`${BRAND.name}.exe written (${(readFileSync(out).length / 1024 / 1024).toFixed(1)} MB)`);
