import { describe, expect, it } from 'vitest';
import { readNames, scanFontFolders, styleScore, type FontHost } from '../src/io/font-files';

/** A `name` table with Windows (UTF-16BE, US English) records. */
function nameTable(records: Record<number, string>) {
  const ids = Object.keys(records).map(Number);
  const strings = ids.map((id) => Buffer.from(records[id], 'utf16le').swap16());
  const head = Buffer.alloc(6 + 12 * ids.length);
  head.writeUInt16BE(ids.length, 2);
  head.writeUInt16BE(head.length, 4);
  let off = 0;
  ids.forEach((id, i) => {
    const r = 6 + i * 12;
    [3, 1, 0x409, id, strings[i].length, off].forEach((v, k) => head.writeUInt16BE(v, r + k * 2));
    off += strings[i].length;
  });
  return Buffer.concat([head, ...strings]);
}
/** A font file holding only a name table, its directory starting at `base` in the file. */
function font(records: Record<number, string>, base = 0) {
  const names = nameTable(records), dir = Buffer.alloc(28);
  dir.writeUInt32BE(0x00010000, 0);
  dir.writeUInt16BE(1, 4);
  dir.write('name', 12);
  dir.writeUInt32BE(base + 28, 20);
  dir.writeUInt32BE(names.length, 24);
  return Buffer.concat([dir, names]);
}
function collection(a: Record<number, string>, b: Record<number, string>) {
  const head = Buffer.alloc(20);
  head.write('ttcf', 0);
  head.writeUInt32BE(2, 8);
  const first = font(a, 20), second = font(b, 20 + first.length);
  head.writeUInt32BE(20, 12);
  head.writeUInt32BE(20 + first.length, 16);
  return Buffer.concat([head, first, second]);
}

const files: Record<string, Buffer> = {
  'C:\\Windows\\Fonts\\toy.ttf': font({ 1: 'Toy Sans', 2: 'Bold Italic' }),
  'C:\\Windows\\Fonts\\both.ttc': collection({ 1: 'Pair One', 2: 'Regular' }, { 1: 'Pair', 2: 'Light', 16: 'Pair Two' }),
  'C:\\Windows\\Fonts\\broken.otf': Buffer.from('no'),
  'C:\\Users\\me\\AppData\\Local\\Microsoft\\Windows\\Fonts\\mine.otf': font({ 1: 'My Own', 2: 'Regular' }),
  'C:\\Windows\\Fonts\\readme.txt': Buffer.from('not a font'),
};
const copy = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const host: FontHost = {
  os: { getEnv: async (n) => (n === 'WINDIR' ? 'C:\\Windows' : 'C:\\Users\\me\\AppData\\Local') },
  filesystem: {
    readDirectory: async (dir) => Object.keys(files).filter((p) => p.slice(0, p.lastIndexOf('\\')) === dir).map((p) => ({ entry: p.slice(p.lastIndexOf('\\') + 1), type: 'FILE' })),
    readBinaryFile: async (path, o) => copy(files[path].subarray(o?.pos ?? 0, o?.size === undefined ? undefined : (o.pos ?? 0) + o.size)),
  },
};

describe('Windows font folders', () => {
  it('lists every face, including collections and the user folder', async () => {
    const faces = await scanFontFolders(host);
    expect(faces.map((f) => `${f.family} | ${f.style}`).sort()).toEqual(['My Own | Regular', 'Pair One | Regular', 'Pair Two | Light', 'Toy Sans | Bold Italic']);
  });
  it('hands out the file of a single font and refuses a collection (its outlines cannot be read)', async () => {
    const faces = await scanFontFolders(host);
    const toy = faces.find((f) => f.family === 'Toy Sans')!;
    expect((await toy.load()).byteLength).toBe(files['C:\\Windows\\Fonts\\toy.ttf'].length);
    await expect(faces.find((f) => f.family === 'Pair Two')!.load()).rejects.toThrow('collection');
  });
  it('reads nothing from an empty name table', () => {
    expect(readNames(new DataView(new ArrayBuffer(6)))).toBeNull();
  });
});

describe('closest style', () => {
  const best = (weight: number, italic: boolean) => ['Regular', 'Italic', 'Bold', 'Bold Italic', 'Semibold', 'Light'].sort((a, b) => styleScore(a, weight, italic) - styleScore(b, weight, italic))[0];
  it('matches weight and slant', () => {
    expect(best(400, false)).toBe('Regular');
    expect(best(700, false)).toBe('Bold');
    expect(best(700, true)).toBe('Bold Italic');
    expect(best(400, true)).toBe('Italic');
    expect(best(600, false)).toBe('Semibold');
    expect(best(300, false)).toBe('Light');
  });
});
