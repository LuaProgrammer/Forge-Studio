// Builds the Rust parts:
//   node scripts/build_rust.mjs wasm     wasm-engine → src/engine/pkg (spell check, path booleans, ZIP); the output is committed
//   node scripts/build_rust.mjs native   native → public/native/mf-native.exe (the Windows desktop helper)
// Uses the rustup target when it's installed; otherwise builds the standard library from rust-src
// (RUSTC_BOOTSTRAP=1 -Zbuild-std), which only needs the `rust-src` component (or the matching rust-lang/rust
// `library/` folder placed at <sysroot>/lib/rustlib/src/rust). wasm-bindgen-cli must match Cargo.lock's version.
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
  cargo('wasm-engine/Cargo.toml', t);
  sh(`wasm-bindgen --target web --out-dir src/engine/pkg wasm-engine/target/${t}/release/wasm_engine.wasm`);
  // wasm-opt from the `binaryen` devDependency, not a system one: old releases (108, Debian/Ubuntu's) scramble the
  // module's second table, and the engine then fails to start.
  const feats = '--enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals --enable-reference-types --enable-multivalue --strip-debug --strip-producers';
  const wasm = 'src/engine/pkg/wasm_engine_bg.wasm';
  sh(`node node_modules/binaryen/bin/wasm-opt -O3 ${feats} ${wasm} -o ${wasm}`);
  // Never leave an engine behind that doesn't start.
  const js = await import(pathToFileURL(join(root, 'src/engine/pkg/wasm_engine.js')).href);
  js.initSync({ module: readFileSync(join(root, wasm)) });
  console.log('engine built and loads');
} else if (what === 'native') {
  const t = 'x86_64-pc-windows-gnu';
  cargo('native/Cargo.toml', t);
  mkdirSync(join(root, 'public/native'), { recursive: true });
  copyFileSync(join(root, `native/target/${t}/release/mf-native.exe`), join(root, 'public/native/mf-native.exe'));
  console.log('public/native/mf-native.exe written');
} else { console.error('usage: build_rust.mjs wasm | native'); process.exit(1); }
