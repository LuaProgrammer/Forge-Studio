// Bumps the app version everywhere it's written (package.json, package-lock.json, neutralino.config.json).
//   node scripts/bump.mjs          0.3.0 → 0.3.1
//   node scripts/bump.mjs minor    0.3.1 → 0.4.0
// Run it before rebuilding VectorForge.exe / .html so every build shows a new number in the status bar.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const kind = process.argv[2] ?? 'patch';
const pkgPath = join(root, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
let [ma, mi, pa] = pkg.version.split('.').map(Number);
if (kind === 'major') { ma++; mi = 0; pa = 0; } else if (kind === 'minor') { mi++; pa = 0; } else if (/^\d+\.\d+\.\d+$/.test(kind)) [ma, mi, pa] = kind.split('.').map(Number); else pa++;
const v = `${ma}.${mi}.${pa}`;
const edit = (file, fn) => { const p = join(root, file); const j = JSON.parse(readFileSync(p, 'utf8')); fn(j); writeFileSync(p, JSON.stringify(j, null, 2) + '\n'); };
edit('package.json', (j) => { j.version = v; });
edit('package-lock.json', (j) => { j.version = v; if (j.packages?.['']) j.packages[''].version = v; });
edit('neutralino.config.json', (j) => { j.version = v; });
console.log(`version ${pkg.version} → ${v}`);
