// Save / Save As (Ctrl+S, Ctrl+Shift+S): every format VectorCraft writes, picked by the file name's extension in the
// save window. VectorForge (.vforge) and SVG (Inkscape SVG with the project inside) open again exactly as they were;
// the rest are the page's art in that format (vector formats keep paths, raster formats are drawn at 1×, 96 dpi).
import type { Editor } from '../core/editor';

export type SaveFormat = 'vforge' | 'svg' | 'plainsvg' | 'svgz' | 'pdf' | 'ai' | 'eps' | 'dxf' | 'emf' | 'wmf' | 'png' | 'jpg' | 'webp' | 'bmp' | 'tiff' | 'ico' | 'psd';
export interface SaveFormatInfo { id: SaveFormat; name: string; ext: string[]; mime: string; /** Reopens with nothing lost. */ lossless: boolean }

export const SAVE_FORMATS: SaveFormatInfo[] = [
  { id: 'vforge', name: 'VectorForge project', ext: ['vforge'], mime: 'application/json', lossless: true },
  { id: 'svg', name: 'SVG (editable in VectorForge)', ext: ['svg'], mime: 'image/svg+xml', lossless: true },
  { id: 'svgz', name: 'Compressed SVG', ext: ['svgz'], mime: 'image/svg+xml', lossless: false },
  { id: 'pdf', name: 'PDF', ext: ['pdf'], mime: 'application/pdf', lossless: false },
  { id: 'ai', name: 'Illustrator (PDF-compatible)', ext: ['ai'], mime: 'application/illustrator', lossless: false },
  { id: 'eps', name: 'EPS', ext: ['eps'], mime: 'application/postscript', lossless: false },
  { id: 'dxf', name: 'DXF (CAD)', ext: ['dxf'], mime: 'image/vnd.dxf', lossless: false },
  { id: 'emf', name: 'Enhanced Metafile', ext: ['emf'], mime: 'image/emf', lossless: false },
  { id: 'wmf', name: 'Windows Metafile', ext: ['wmf'], mime: 'image/wmf', lossless: false },
  { id: 'png', name: 'PNG', ext: ['png'], mime: 'image/png', lossless: false },
  { id: 'jpg', name: 'JPEG', ext: ['jpg', 'jpeg'], mime: 'image/jpeg', lossless: false },
  { id: 'webp', name: 'WebP', ext: ['webp'], mime: 'image/webp', lossless: false },
  { id: 'bmp', name: 'BMP', ext: ['bmp'], mime: 'image/bmp', lossless: false },
  { id: 'tiff', name: 'TIFF', ext: ['tif', 'tiff'], mime: 'image/tiff', lossless: false },
  { id: 'ico', name: 'Windows icon', ext: ['ico'], mime: 'image/x-icon', lossless: false },
  { id: 'psd', name: 'Photoshop', ext: ['psd'], mime: 'image/vnd.adobe.photoshop', lossless: false },
];

/** The format a file name asks for (by its extension), or null. */
export function formatOfPath(path: string): SaveFormatInfo | null {
  const m = /\.([a-z0-9]+)$/i.exec(path);
  if (!m) return null;
  const e = m[1].toLowerCase();
  return SAVE_FORMATS.find((f) => f.ext.includes(e)) ?? null;
}

/** The save window's file types, the document's own format first. */
export function saveFilters(first: SaveFormat = 'vforge') {
  const list = [...SAVE_FORMATS].sort((a, b) => (a.id === first ? -1 : b.id === first ? 1 : 0));
  return list.map((f) => ({ name: f.name, ext: f.ext, mime: f.mime }));
}

/** The whole document (its page) in a format. */
export async function encodeDocument(ed: Editor, f: SaveFormat, serialize: () => string): Promise<Blob | string> {
  const s = ed.store;
  switch (f) {
    case 'vforge': return serialize();
    case 'svg': case 'plainsvg': case 'svgz': {
      const { exportSVG } = await import('@forge/drawing/io/svg-export');
      const svg = exportSVG(s, { embedProject: f === 'svg' });
      if (f !== 'svgz') return svg;
      const { encodeSVGZ } = await import('./formats');
      return encodeSVGZ(svg);
    }
    case 'pdf': case 'ai': {
      const { exportPDF } = await import('./pdf-export');
      const pdf = await exportPDF(ed, {});
      return f === 'ai' ? new Blob([pdf], { type: 'application/illustrator' }) : pdf;
    }
    case 'eps': case 'dxf': case 'emf': case 'wmf': {
      const v = await import('./vector-formats');
      return f === 'eps' ? v.encodeEPS(s) : f === 'dxf' ? v.encodeDXF(s) : f === 'emf' ? v.encodeEMF(s) : v.encodeWMF(s);
    }
    case 'png': case 'jpg': case 'webp': {
      const { renderRasterBlob } = await import('./png-export');
      const region = { x: 0, y: 0, w: s.doc.width, h: s.doc.height };
      const bg = s.doc.background.alpha > 0 ? s.doc.background : f === 'jpg' ? { color: '#ffffff', alpha: 1 } : undefined;
      const blob = await renderRasterBlob(ed, { region, scale: 1, bleed: false, bgColor: bg }, f === 'png' ? 'image/png' : f === 'jpg' ? 'image/jpeg' : 'image/webp', 0.92);
      if (!blob) throw new Error('Nothing to draw');
      return blob;
    }
    case 'bmp': case 'tiff': case 'ico': case 'psd': {
      const { renderRaster } = await import('./png-export');
      const fm = await import('./formats');
      const region = { x: 0, y: 0, w: s.doc.width, h: s.doc.height };
      const bg = s.doc.background.alpha > 0 ? s.doc.background : undefined;
      const out = renderRaster(ed, { region, scale: f === 'ico' ? Math.max(1, 512 / Math.max(region.w, region.h)) : 1, bleed: false, bgColor: bg });
      if (!out) throw new Error('Nothing to draw');
      return f === 'bmp' ? fm.encodeBMP(out.pixels, out.width, out.height) : f === 'tiff' ? fm.encodeTIFF(out.pixels, out.width, out.height, 96) : f === 'psd' ? fm.encodePSD(out.pixels, out.width, out.height, s.doc.name) : fm.encodeICO(out.canvas);
    }
  }
}
