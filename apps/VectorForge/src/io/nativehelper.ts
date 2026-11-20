// The desktop helper (native/, Rust → public/native/vf-native.exe), used by VectorForge.exe only. The app copies it
// next to its data (%APPDATA%\VectorForge) the first time and runs it with Neutralino's os.execCommand from that
// folder, so the command line never carries a quoted path (cmd.exe's quoting rules can't mangle anything).
//
// What it does: pick a color or a gradient from anywhere on any monitor (native/src/main.rs), offer VectorForge as an
// SVG app in Windows (file types), and pass files double-clicked in Explorer to the running app (open-requests.txt +
// the `running` heartbeat written here).
import { native } from '../ui/titlebar';

let ready: Promise<string | null> | null = null;
const HELPER = 'vf-native.exe';
// Bump with the helper: an older copy in AppData is replaced.
const HELPER_VERSION = '0.1.0';

/** The folder the helper (and the heartbeat / open requests) live in, or null outside the exe. */
export async function helperDir(): Promise<string | null> {
  const n = native();
  if (!n) return null;
  const base = await n.os.getPath('data').catch(() => '');
  return base ? `${base.replace(/[\\/]+$/, '')}\\VectorForge` : null;
}

/** Copy the helper into AppData (once per version). */
function ensure(): Promise<string | null> {
  ready ??= (async () => {
    const n = native(), dir = await helperDir();
    if (!n || !dir) return null;
    try { await n.filesystem.createDirectory(dir); } catch { /* there */ }
    const stamp = `${dir}\\vf-native.version`;
    const have = await n.filesystem.readFile(stamp).catch(() => '');
    const exists = await n.filesystem.getStats(`${dir}\\${HELPER}`).then(() => true, () => false);
    if (!exists || have.trim() !== HELPER_VERSION) {
      const r = await fetch(`${import.meta.env.BASE_URL ?? '/'}native/${HELPER}`.replace(/\/+/g, '/'));
      if (!r.ok) return null;
      await n.filesystem.writeBinaryFile(`${dir}\\${HELPER}`, await r.arrayBuffer());
      await n.filesystem.writeFile(stamp, HELPER_VERSION);
    }
    return dir;
  })().catch(() => { ready = null; return null; });
  return ready;
}

/** Is the helper usable here (the exe on Windows)? */
export const hasHelper = () => !!native();

/** Run the helper; its one line of JSON, or null when it can't run. */
export async function runHelper<T = Record<string, unknown>>(args: string, stdIn?: string): Promise<T | null> {
  const n = native(), dir = await ensure();
  if (!n || !dir) return null;
  try {
    const r = await n.os.execCommand(`${HELPER} ${args}`, { cwd: dir, ...(stdIn !== undefined ? { stdIn } : {}) });
    const line = r.stdOut.trim().split(/\r?\n/).pop() ?? '';
    return line ? (JSON.parse(line) as T) : null;
  } catch { return null; }
}

// ───── opening files from Explorer ─────

/** The exe's own path (for the file association's command). */
export function appExePath(): string {
  const g = window as unknown as { NL_ARGS?: string[]; NL_PATH?: string };
  const a0 = g.NL_ARGS?.[0] ?? '';
  if (/^[a-z]:[\\/]/i.test(a0) || a0.startsWith('\\\\')) return a0;
  return `${(g.NL_PATH ?? '.').replace(/[\\/]+$/, '')}\\${a0.split(/[\\/]/).pop() || 'VectorForge.exe'}`;
}

const OPENABLE = /\.(svgz?|vforge|png|jpe?g|webp)$/i;

/** Files the exe was started with (Explorer's "Open with", a double-click once VectorForge is the SVG app). */
export function launchFiles(): string[] {
  const args = (window as unknown as { NL_ARGS?: string[] }).NL_ARGS ?? [];
  return args.slice(1).filter((a) => !a.startsWith('--') && OPENABLE.test(a));
}

/**
 * While the exe runs: a heartbeat file every 3 s (the helper's `open` sees the app is running) and a look at
 * open-requests.txt every second (files double-clicked while the app is open).
 */
export async function watchOpenRequests(open: (path: string) => Promise<void>) {
  const n = native(), dir = await helperDir();
  if (!n || !dir) return;
  try { await n.filesystem.createDirectory(dir); } catch { /* there */ }
  const beat = () => n.filesystem.writeFile(`${dir}\\running`, String(Date.now())).catch(() => {});
  void beat();
  setInterval(beat, 3000);
  const req = `${dir}\\open-requests.txt`;
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const t = await n.filesystem.readFile(req).catch(() => '');
      if (t.trim()) {
        await n.filesystem.remove(req).catch(() => n.filesystem.writeFile(req, ''));
        void n.window.unminimize?.().catch(() => {});
        void n.window.show?.().catch(() => {});
        void n.window.focus?.().catch(() => {});
        for (const p of t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) await open(p);
      }
    } finally { busy = false; }
  }, 1000);
}

/**
 * Offer VectorForge for SVG files (and make .vforge projects open with it). Windows lets only the user pick the
 * default app, so Settings › Default apps opens on VectorForge's page afterwards.
 */
export async function registerFileTypes(): Promise<boolean> {
  const r = await runHelper<{ ok: boolean }>('register', appExePath() + '\n');
  if (!r?.ok) return false;
  await native()?.os.open('ms-settings:defaultapps?registeredAppUser=VectorForge').catch(() => {});
  return true;
}
