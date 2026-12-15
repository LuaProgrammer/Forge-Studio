// MotionForge.exe uses a normal Windows window. This connects the page to the exe's native side (file dialogs,
// writing files, fonts, the helper); the browser version has none of it. (Cloned from VectorForge's ui/titlebar.ts.)
export interface NL {
  init(): void;
  window: { setTitle(t: string): Promise<void>; show?(): Promise<void>; focus?(): Promise<void>; unminimize?(): Promise<void> };
  app: { exit(code?: number): Promise<void> };
  os: {
    showSaveDialog(title?: string, o?: { defaultPath?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string>;
    showOpenDialog(title?: string, o?: { defaultPath?: string; filters?: { name: string; extensions: string[] }[]; multiSelections?: boolean }): Promise<string[]>;
    showFolderDialog(title?: string, o?: { defaultPath?: string }): Promise<string>;
    getPath(name: 'documents' | 'pictures' | 'downloads' | 'data' | 'temp'): Promise<string>;
    getEnv(key: string): Promise<string>;
    execCommand(cmd: string, o?: { background?: boolean; stdIn?: string; cwd?: string }): Promise<{ pid: number; stdOut: string; stdErr: string; exitCode: number }>;
    open(url: string): Promise<void>;
  };
  filesystem: {
    writeBinaryFile(path: string, data: ArrayBuffer): Promise<void>;
    appendBinaryFile(path: string, data: ArrayBuffer): Promise<void>;
    readBinaryFile(path: string, o?: { pos?: number; size?: number }): Promise<ArrayBuffer>;
    readDirectory(path: string): Promise<{ entry: string; type: 'FILE' | 'DIRECTORY'; path?: string }[]>;
    getStats(path: string): Promise<{ size: number; isFile: boolean; isDirectory: boolean }>;
    createDirectory(path: string): Promise<void>;
    writeFile(path: string, data: string): Promise<void>;
    readFile(path: string): Promise<string>;
    remove(path: string): Promise<void>;
  };
}

let nl: NL | null = null;
/** The exe's native API, or null in a browser. */
export function native(): NL | null { return nl; }

export function connectNative() {
  const N = (window as unknown as { Neutralino?: NL }).Neutralino;
  if (!N) return;
  try { N.init(); nl = N; } catch { nl = null; }
}
