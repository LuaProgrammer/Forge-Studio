// First: it puts the settings kept on disk in place before anything reads them.
import { native } from '@forge/desktop';
import { IMAGE_FILLS } from '@forge/drawing/renderer/paint';
import { setupNodeEditor } from './tools/node-editor';
import { setupColorRows } from './ui/properties/color-rows';
import { setupEffectsSection } from './ui/properties/section-effects';
import { setupHelpersSection } from './ui/properties/section-helpers';
import { setupParticlesSection } from './ui/properties/section-particles';
import { setupAlignBar } from './ui/properties/align';
import { setupKeyLabels } from './app/keymap';
import { init } from './app/init';
import './app/keyboard'; // the window's key handlers (installed on load)
import './styles/theme.css';
import '@forge/controls/controls.css';
import '@forge/controls/workspace.css';
import '@forge/controls/frame.css';
import '@forge/controls/sections.css';
import '@forge/controls/colorpicker.css';
import '@forge/controls/gradient.css';
import '@forge/controls/richtext.css';
import '@forge/controls/layerlist.css';
import '@forge/controls/startscreen.css';
import '@forge/controls/shortcuts.css';
import '@forge/controls/quicksearch.css';
import '@forge/controls/codeeditor.css';
import '@forge/controls/extensions.css';
import '@forge/controls/closechoice.css';
import '@forge/controls/filterbar.css';
import '@forge/controls/menu.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/shell.css';
import './styles/toolbox.css';
import './styles/scrollbars.css';
import './styles/panels.css';
import './styles/timeline.css';
import './styles/overlays.css';
import './styles/prefs.css';
import './styles/home.css';

// MotionForge.exe keeps picture fills at up to 8192 px a side (a browser 2048), in up to an eighth of the computer's RAM.
const ram = native()?.info.system.ram;
if (ram) Object.assign(IMAGE_FILLS, { side: ram >= 8 * 2 ** 30 ? 8192 : 4096, pixels: Math.max(IMAGE_FILLS.pixels, ram / 8 / 4) });

setupNodeEditor();
setupColorRows();
setupEffectsSection();
setupHelpersSection();
setupParticlesSection();
setupAlignBar();
setupKeyLabels();
init();

// MotionForge.exe serves the app itself (the files are inside the exe), so it must never run from the offline cache:
// drop any worker and cache left by an older build.
const desktop = !!native();
if (desktop && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then(async (regs) => {
    if (!regs.length) return;
    await Promise.all(regs.map((r) => r.unregister()));
    for (const k of await caches.keys()) await caches.delete(k);
    location.reload();
  });
}
if (!desktop && 'serviceWorker' in navigator && import.meta.env.PROD && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('service worker registration failed', err));
  });
}
