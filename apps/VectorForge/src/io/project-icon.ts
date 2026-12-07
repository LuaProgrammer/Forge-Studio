// Project files get their own icon (brand/file-icon.svg → public/icons/file.ico) in Explorer. The desktop helper
// points them at the exe's icon when it registers the file types, so afterwards a .reg file, imported from the
// helper's folder (no path on the command line), points them at the .ico instead.
import { native } from '../ui/titlebar';
import { helperDir } from './nativehelper';

const PROG = 'VectorForge.vforge';
const KEY = 'HKCU\\Software\\Classes\\' + PROG + '\\DefaultIcon';
const ICO = 'project-file.ico';

/** The .reg file's text: `icon` as the DefaultIcon of this user's project file type. */
export function iconReg(icon: string): string {
  const value = icon.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `Windows Registry Editor Version 5.00\r\n\r\n[HKEY_CURRENT_USER\\Software\\Classes\\${PROG}\\DefaultIcon]\r\n@="${value}"\r\n`;
}

/** Copy the .ico next to the helper and point project files at it. */
export async function setProjectIcon(): Promise<boolean> {
  const n = native(), dir = await helperDir();
  if (!n || !dir) return false;
  try {
    try { await n.filesystem.createDirectory(dir); } catch { /* there */ }
    const r = await fetch(`${import.meta.env.BASE_URL ?? '/'}icons/file.ico`.replace(/\/+/g, '/'));
    if (!r.ok) return false;
    await n.filesystem.writeBinaryFile(`${dir}\\${ICO}`, await r.arrayBuffer());
    // reg.exe reads UTF-16 with a byte-order mark (the user's folder can hold any characters).
    const text = '\ufeff' + iconReg(`${dir}\\${ICO}`), bytes = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); bytes[i * 2] = c & 255; bytes[i * 2 + 1] = c >> 8; }
    await n.filesystem.writeBinaryFile(`${dir}\\project-icon.reg`, bytes.buffer);
    if ((await n.os.execCommand('reg import project-icon.reg', { cwd: dir })).exitCode) return false;
    // Explorer redraws its icons.
    await n.os.execCommand('ie4uinit.exe -show', { cwd: dir }).catch(() => null);
    return true;
  } catch { return false; }
}

/** At startup: file types registered before the project icon existed get it. */
export async function refreshProjectIcon() {
  const n = native();
  if (!n) return;
  const q = await n.os.execCommand(`reg query ${KEY} /ve`).catch(() => null);
  if (!q || q.exitCode) return;
  // Not set yet, or set to an .ico that has since been moved or deleted (Explorer then shows a blank page).
  const dir = await helperDir(), path = q.stdOut.split(/\r?\n/).map((l) => l.match(/REG_SZ\s+(.+)$/)?.[1]?.trim()).find(Boolean);
  const there = !!path && path.includes(ICO) && (await n.filesystem.getStats(path).then(() => true, () => false));
  if (dir && !there) await setProjectIcon();
}
