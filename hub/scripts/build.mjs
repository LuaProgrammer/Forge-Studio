// The hub's page into dist/ (npm run build), and with --exe also ForgeStudio.exe at the top of the repository, with
// WebView2Loader.dll beside it. The exe is built as the other apps' are: see apps/VectorForge/scripts/build_exe.mjs.
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hub = join(dirname(fileURLToPath(import.meta.url)), '..'), top = join(hub, '..'), dist = join(hub, 'dist'), desktop = join(hub, 'desktop');
const { version } = JSON.parse(readFileSync(join(hub, 'package.json'), 'utf8'));
rmSync(dist, { recursive: true, force: true }); mkdirSync(join(dist, 'logos'), { recursive: true });
await build({ entryPoints: { app: join(hub, 'src/main.ts'), style: join(hub, 'src/style.css') }, bundle: true, minify: true, outdir: dist, target: 'es2022', loader: { '.woff2': 'file' }, external: ['*.svg'] });
copyFileSync(join(hub, 'src/index.html'), join(dist, 'index.html'));
copyFileSync(join(hub, 'brand/logo.svg'), join(dist, 'logos/ForgeStudio.svg'));
for (const a of ['VectorForge', 'MotionForge', 'SurfacePaint', 'ClipForge']) copyFileSync(join(top, 'apps', a, 'brand/logo.svg'), join(dist, 'logos', `${a}.svg`));
console.log(`hub ${version} built`);

if (process.argv.includes('--exe')) {
  const say = (c) => execSync(c, { cwd: desktop }).toString().trim(), gnu = 'x86_64-pc-windows-gnu', msvc = 'x86_64-pc-windows-msvc';
  const target = say('rustc -vV').includes(`host: ${msvc}`) ? msvc : gnu, ready = existsSync(join(say('rustc --print sysroot'), 'lib/rustlib', target));
  execSync(`cargo build --release --target ${target}${ready ? '' : ' -Zbuild-std=std,panic_abort'}`, { cwd: desktop, stdio: 'inherit', env: { ...process.env, ...(ready ? {} : { RUSTC_BOOTSTRAP: '1' }) } });
  const out = join(desktop, 'target', target, 'release');
  copyFileSync(join(out, 'ForgeStudio.exe'), join(top, 'ForgeStudio.exe'));
  if (target === gnu) copyFileSync(readdirSync(join(out, 'build')).filter((d) => d.startsWith('webview2-com-sys-')).map((d) => join(out, 'build', d, 'out/x64/WebView2Loader.dll')).find(existsSync), join(top, 'WebView2Loader.dll'));
  const exe = readFileSync(join(top, 'ForgeStudio.exe'));
  if (!exe.includes(version)) { console.error(`ForgeStudio.exe doesn't hold version ${version}`); process.exit(1); }
  console.log(`ForgeStudio.exe ${version} written (${(exe.length / 1048576).toFixed(1)} MB)`);
}
