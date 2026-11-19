// Writes brand/brand.json into the files that can't import it: index.html, the PWA manifest, the desktop config,
// and the favicon (copied from brand/logo.svg). Runs before every build (npm run brand / build / exe / build:single).
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BRAND = JSON.parse(readFileSync(join(root, 'brand/brand.json'), 'utf8'));
const edit = (file, fn) => { const p = join(root, file), a = readFileSync(p, 'utf8'), b = fn(a); if (a !== b) writeFileSync(p, b); };

edit('index.html', (s) => s
  .replace(/<title>[^<]*<\/title>/, `<title>${BRAND.name}</title>`)
  .replace(/<meta name="description" content="[^"]*"/, `<meta name="description" content="${BRAND.name} — ${BRAND.description}"`)
  .replace(/<meta name="theme-color" content="[^"]*"/, `<meta name="theme-color" content="${BRAND.themeColor}"`));
edit('public/manifest.json', (s) => { const m = JSON.parse(s); Object.assign(m, { name: BRAND.name, short_name: BRAND.name, description: BRAND.description, theme_color: BRAND.themeColor }); return JSON.stringify(m, null, 2) + '\n'; });
edit('neutralino.config.json', (s) => {
  const c = JSON.parse(s);
  Object.assign(c, { applicationId: BRAND.appId, applicationName: BRAND.name, description: BRAND.name, author: BRAND.name });
  if (c.modes?.window) c.modes.window.title = BRAND.name;
  if (c.cli) c.cli.binaryName = BRAND.name;
  return JSON.stringify(c, null, 2) + '\n';
});
copyFileSync(join(root, 'brand', BRAND.logo), join(root, 'public/icons/favicon.svg'));
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(`Brand applied: ${BRAND.name}`);
