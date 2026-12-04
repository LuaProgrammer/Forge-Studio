// The desktop helper (native/, Rust → public/native/mf-native.exe), used by MotionForge.exe only. The app copies it
// next to its data (%APPDATA%\MotionForge) the first time and runs it with Neutralino's os.execCommand from that
// folder, so the command line never carries a quoted path. (Cloned from VectorForge's io/nativehelper.ts.)
//
// What it does: pick a color from anywhere on any monitor, make .mfproj files open with MotionForge, and pass files
// double-clicked in Explorer to the running app (open-requests.txt + the `running` heartbeat written here).
import { native } from './neutralino';

let ready: Promise<string | null> | null = null;
const HELPER = 'mf-native.exe';
// Bump with the helper: an older copy in AppData is replaced.
const HELPER_VERSION = '0.1.0';

/** The folder the helper (and the heartbeat / open requests) live in, or null outside the exe. */
export async function helperDir(): Promise<string | null> {
  const n = native();
  if (!n) return null;
  const base = await n.os.getPath('data').catch(() => '');
  return base ? `${base.replace(/[\\/]+$/, '')}\\MotionForge` : null;
}

/** Copy the helper into AppData (once per version). */
function ensure(): Promise<string | null> {
  ready ??= (async () => {
    const n = native(), dir = await helperDir();
    if (!n || !dir) return null;
    try { await n.filesystem.createDirectory(dir); } catch { /* there */ }
    const stamp = `${dir}\\mf-native.version`;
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

type EyeDropperCtor = new () => { open(): Promise<{ sRGBHex: string }> };
const eyeDropper = () => (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;
export const canPickScreenColor = () => !!native() || !!eyeDropper();
/** A color from anywhere on screen ("#rrggbb"), or null when cancelled. */
export async function pickScreenColor(): Promise<string | null> {
  if (native()) return (await runHelper<{ hex?: string }>('pick'))?.hex ?? null;
  const E = eyeDropper();
  if (!E) return null;
  try { return (await new E().open()).sRGBHex; } catch { return null; }
}

// ───── opening files from Explorer ─────

/** The exe's own path (for the file association's command). */
export function appExePath(): string {
  const g = window as unknown as { NL_ARGS?: string[]; NL_PATH?: string };
  const a0 = g.NL_ARGS?.[0] ?? '';
  if (/^[a-z]:[\\/]/i.test(a0) || a0.startsWith('\\\\')) return a0;
  return `${(g.NL_PATH ?? '.').replace(/[\\/]+$/, '')}\\${a0.split(/[\\/]/).pop() || 'MotionForge.exe'}`;
}

/** Projects the exe was started with (a double-click in Explorer). */
export function launchFiles(): string[] {
  const args = (window as unknown as { NL_ARGS?: string[] }).NL_ARGS ?? [];
  return args.slice(1).filter((a) => !a.startsWith('--') && /\.mfproj$/i.test(a));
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

/** Make .mfproj files open with MotionForge. */
export async function registerFileTypes(): Promise<boolean> {
  return !!(await runHelper<{ ok: boolean }>('register', appExePath() + '\n'))?.ok;
}
