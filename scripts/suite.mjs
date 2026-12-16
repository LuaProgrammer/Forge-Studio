// One command for every app in the suite.
//   npm run setup               install what each app needs
//   npm run check               types and tests of each app, and that the parts they share are still the same
//   npm run build               each web app
//   npm run exe                 each app's Windows exe
// Add an app's name to do only that one: npm run check -- VectorForge
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { apps } = JSON.parse(readFileSync(join(root, 'brand/suite.json'), 'utf8'));
const forge = { dir: '', setup: ['npm ci --no-audit --no-fund'], check: ['npx tsc --noEmit', 'npx vitest run'], build: ['npx vite build'], exe: ['npm run exe'] };
const APPS = {
  VectorForge: forge,
  MotionForge: forge,
  // Its web app is in app/. The exe is only the window and the server and reads app/dist beside it, so it is rebuilt only
  // when desktop/ changes (apps/SurfacePaint/desktop/README.md).
  SurfacePaint: { dir: 'app', setup: ['npm ci --no-audit --no-fund'], check: ['npx tsc --noEmit -p .'], build: ['npm run build', 'git checkout -- dist/vendor'], exe: [] },
};
const HUB = { dir: '../../hub', setup: ['npm ci --no-audit --no-fund'], check: ['npx tsc --noEmit'], build: ['npm run build'], exe: ['npm run exe'] };
APPS.hub = HUB;
const [what, ...only] = process.argv.slice(2);
const pick = only.length ? [...apps, 'hub'].filter((a) => only.some((o) => o.toLowerCase() === a.toLowerCase())) : [...apps, 'hub'];
if (!forge[what] || what === 'dir' || !pick.length) { console.error(`usage: suite.mjs setup | check | build | exe  [${apps.join(' | ')}]`); process.exit(2); }

const failed = [];
// The shared code has a few packages of its own; every app needs them.
if (what === 'setup') { console.log('\n── packages/drawing: npm ci'); execSync('npm ci --no-audit --no-fund', { cwd: join(root, 'packages/drawing'), stdio: 'inherit' }); }
for (const name of pick) {
  const cwd = join(root, 'apps', name, APPS[name].dir);
  for (const cmd of APPS[name][what]) {
    console.log(`\n── ${name}: ${cmd}`);
    try { execSync(cmd, { cwd, stdio: 'inherit' }); } catch { failed.push(`${name}: ${cmd}`); break; }
  }
}
if (what === 'check' && !only.length) {
  console.log('\n── shared parts');
  try { execSync('node scripts/shared.mjs ../MotionForge', { cwd: join(root, 'apps/VectorForge'), stdio: 'inherit' }); } catch { failed.push('VectorForge and MotionForge no longer share the same files (npm run shared -- <folder> --take)'); }
}
if (failed.length) { console.error(`\nFailed:\n  ${failed.join('\n  ')}`); process.exit(1); }
console.log('\nAll good');
