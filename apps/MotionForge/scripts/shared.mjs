// The parts both apps share are the same files in both repositories, until they live in one place:
//   desktop/shell (the Tauri window and local server) · src/desktop (the page's side of it) · wasm-geometry (the Rust
//   geometry engine)
//   node scripts/shared.mjs <path to the other app's folder>          says which files differ
//   node scripts/shared.mjs <path to the other app's folder> --take   copies the other app's files here
// The other folder is taken to be next to this one when no path is given.
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const me = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).name;
const arg = process.argv.slice(2).find((a) => !a.startsWith('--'));
const other = arg ?? ['VectorForge', 'MotionForge', 'vectorforge', 'motionforge'].filter((n) => n.toLowerCase() !== me).map((n) => join(here, '..', n)).find(existsSync);
if (!other || !existsSync(join(other, 'desktop/shell'))) { console.error('Where is the other app? Give its folder.'); process.exit(2); }
const SHARED = ['desktop/shell', 'src/desktop', 'wasm-geometry/src', 'wasm-geometry/Cargo.toml', 'scripts/shared.mjs'];
const walk = (p) => (!existsSync(p) ? [] : statSync(p).isDirectory() ? readdirSync(p).flatMap((f) => walk(join(p, f))) : [p]);
const list = (root) => SHARED.flatMap((s) => walk(join(root, s))).map((p) => relative(root, p));
const bad = [...new Set([...list(here), ...list(other)])].filter((f) => { const a = join(here, f), b = join(other, f); return !existsSync(a) || !existsSync(b) || !readFileSync(a).equals(readFileSync(b)); });
if (process.argv.includes('--take')) {
  for (const s of SHARED) { rmSync(join(here, s), { recursive: true, force: true }); cpSync(join(other, s), join(here, s), { recursive: true }); }
  console.log(bad.length ? `Taken from ${other}:\n  ${bad.join('\n  ')}` : 'Already the same');
} else if (bad.length) { console.log(`Different from ${other}:\n  ${bad.join('\n  ')}`); process.exit(1); } else console.log('The shared parts are the same');
