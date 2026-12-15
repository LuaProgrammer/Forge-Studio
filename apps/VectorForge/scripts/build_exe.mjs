// Builds <name>.exe (Windows): the web app in dist/ inside a Tauri 2 window, with its desktop side in Rust (desktop/).
// The app is built into the exe and served on its own address on this computer, so it needs nothing but the exe and
// WebView2Loader.dll beside it (Windows 10 and 11 have WebView2 itself).
//   npm run exe                 (builds dist/ first, then <name>.exe in the repo root)
//   npm run exe -- --skip-web   (dist/ as it is)
// On Windows with Visual Studio's build tools it uses Rust's usual target; anywhere else the mingw-w64 one
// (`x86_64-pc-windows-gnu`; on Linux: apt install mingw-w64). Without that target's standard library installed
// (`rustup target add x86_64-pc-windows-gnu`) it is built from the rust-src component.
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND } from './apply_brand.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), desktop = join(root, 'desktop');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const run = (cmd, cwd = root, env = {}) => execSync(cmd, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
const say = (cmd) => execSync(cmd, { cwd: desktop }).toString().trim();

if (!process.argv.includes('--skip-web')) run('npx vite build');
const cargo = readFileSync(join(desktop, 'app/Cargo.toml'), 'utf8'), pkgName = /^name = "(.+)"/m.exec(cargo)[1], bin = /\[\[bin\]\]\s+name = "(.+)"/.exec(cargo)[1];
const gnu = 'x86_64-pc-windows-gnu', msvc = 'x86_64-pc-windows-msvc';
const target = say('rustc -vV').includes(`host: ${msvc}`) ? msvc : gnu;
const ready = existsSync(join(say('rustc --print sysroot'), 'lib/rustlib', target));
run(`cargo build --release -p ${pkgName} --target ${target}${ready ? '' : ' -Zbuild-std=std,panic_abort'}`, desktop, ready ? {} : { RUSTC_BOOTSTRAP: '1' });

const out = join(desktop, 'target', target, 'release');
copyFileSync(join(out, `${bin}.exe`), join(root, `${BRAND.name}.exe`));
// The mingw build finds WebView2 through Microsoft's loader; the Visual Studio one has it inside.
if (target === gnu) {
  const dir = readdirSync(join(out, 'build')).filter((d) => d.startsWith('webview2-com-sys-')).map((d) => join(out, 'build', d, 'out/x64/WebView2Loader.dll')).find(existsSync);
  copyFileSync(dir ?? join(out, 'WebView2Loader.dll'), join(root, 'WebView2Loader.dll'));
}
const exe = readFileSync(join(root, `${BRAND.name}.exe`));
if (!exe.includes(version)) { console.error(`${BRAND.name}.exe doesn't hold version ${version}`); process.exit(1); }
console.log(`${BRAND.name}.exe ${version} written (${(statSync(join(root, `${BRAND.name}.exe`)).size / 1024 / 1024).toFixed(1)} MB)`);
