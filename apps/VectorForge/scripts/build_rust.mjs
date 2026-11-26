// Builds the Rust parts:
//   node scripts/build_rust.mjs wasm     wasm-geometry → wasm-geometry/pkg (the app's geometry and pixel engine)
//   node scripts/build_rust.mjs native   native → public/native/vf-native.exe (the Windows desktop helper)
// Uses the rustup target when it's installed; otherwise builds the standard library from rust-src
// (RUSTC_BOOTSTRAP=1 -Zbuild-std), which only needs the `rust-src` component (or the matching rust-lang/rust
// `library/` folder placed at <sysroot>/lib/rustlib/src/rust). wasm-bindgen-cli must match Cargo.lock's version.
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const what = process.argv[2] ?? 'wasm';
const sh = (cmd, env = {}) => execSync(cmd, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
const sysroot = execSync('rustc --print sysroot').toString().trim();
const has = (t) => existsSync(join(sysroot, 'lib/rustlib', t));
const cargo = (manifest, target) => has(target)
  ? sh(`cargo build --release --manifest-path ${manifest} --target ${target}`)
  : sh(`cargo build --release --manifest-path ${manifest} --target ${target} -Zbuild-std=std,panic_abort`, { RUSTC_BOOTSTRAP: '1' });

if (what === 'wasm') {
  const t = 'wasm32-unknown-unknown';
  cargo('wasm-geometry/Cargo.toml', t);
  sh(`wasm-bindgen --target web --out-dir wasm-geometry/pkg wasm-geometry/target/${t}/release/wasm_geometry.wasm`);
  // wasm-opt from binaryen (installed, or the npm package when it isn't), with the features rustc emits.
  const feats = '--enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals --enable-reference-types --enable-multivalue';
  const opt = `-O3 ${feats} wasm-geometry/pkg/wasm_geometry_bg.wasm -o wasm-geometry/pkg/wasm_geometry_bg.wasm`;
  try { sh(`wasm-opt ${opt}`); } catch { try { sh(`npx --yes -p binaryen wasm-opt ${opt}`); } catch { console.log('(wasm-opt not found: skipped)'); } }
} else if (what === 'native') {
  const t = 'x86_64-pc-windows-gnu';
  cargo('native/Cargo.toml', t);
  mkdirSync(join(root, 'public/native'), { recursive: true });
  copyFileSync(join(root, `native/target/${t}/release/vf-native.exe`), join(root, 'public/native/vf-native.exe'));
  console.log('public/native/vf-native.exe written');
} else { console.error('usage: build_rust.mjs wasm | native'); process.exit(1); }
