import { BRAND } from '../brand';
// Before exporting for Roblox: things worth knowing that the textures alone do not show. Each is a short note with
// what to do about it; none stops the export.
// From Roblox's texture specifications (create.roblox.com/docs/art/modeling/texture-specifications): PBR maps up to
// 1024 × 1024 for characters and clothing, OpenGL tangent-space normals, and textures may be downsampled in game.
import * as THREE from 'three';
import { M, checkHealth } from '../core/model';
import { G, RES } from '../core/core';
import { makeRT, pass, renderer } from '../gl/gpu';
import { matCopy } from '../gl/shaders';
import { TS } from '../layers/sets';
import { allLayers } from '../core/state';

export interface ExportNote { level: 'warn' | 'info'; text: string }
const pct = (x: number) => (x < 0.01 ? '<1' : Math.round(x * 100)) + '%';

/** A channel of the active texture set, shrunk to 128 × 128 and read back (values 0-255, RGBA). */
function small(rt: THREE.WebGLRenderTarget): Uint8Array {
  const n = 128; const t = makeRT(n, n);
  try { const u = matCopy.uniforms; u.uSrc.value = rt.texture; u.uMode.value = 0; u.uFlipV.value = 0; u.uLin.value = 0; pass(matCopy, t); const px = new Uint8Array(n * n * 4); renderer.readRenderTargetPixels(t, 0, 0, n, n, px); return px; }
  finally { t.dispose(); }
}

/** Notes for an export at `size` (forRoblox: the SurfaceAppearance set, not another engine's preset). */
export function exportNotes(size: number, forRoblox: boolean): ExportNote[] {
  const md = M.model; if (!md) return [];
  const out: ExportNote[] = [];
  const hh = md.health || checkHealth();
  if (hh.outside > 0) out.push({ level: 'warn', text: `${pct(hh.outside)} of the triangles have UVs outside the 0–1 square. Roblox repeats the texture there, so those parts show the wrong paint. Fix the UVs in Blender (or let ${BRAND.name} make new ones when you open the mesh), then export the mesh with them.` });
  if (hh.overlap > 0.03) out.push({ level: 'info', text: `About ${pct(hh.overlap)} of the UV area is used more than once (mirrored or stacked islands). Paint there shows on every copy: fine for symmetrical parts, not for text or one-sided details.` });
  if (!allLayers().length) out.push({ level: 'warn', text: 'This texture set has no layers yet: the maps will be plain default values.' });
  if (forRoblox && size > 1024) out.push({ level: 'info', text: `Exporting at ${size} × ${size}. Roblox’s texture guide lists 1024 × 1024 as the most for PBR maps on characters and clothing, and may shrink textures in game when many are on screen. 1024 is the safe choice unless this is a large hero asset.` });
  if (forRoblox && TS.sets.length > 1) out.push({ level: 'info', text: `${TS.sets.length} texture sets export as ${TS.sets.length} sets of maps. In Roblox each one goes on its own MeshPart with its own SurfaceAppearance (split the mesh by material in Blender to match).` });
  // glow on a dark base color: Roblox multiplies the emissive by the color map, so it barely shows
  try {
    if (G.out.emis && G.out.color) {
      const e = small(G.out.emis), c = small(G.out.color); let glow = 0, dark = 0;
      for (let i = 0; i < e.length; i += 4) {
        if (e[i] < 25) continue; glow++;
        const lum = (0.2126 * c[i] + 0.7152 * c[i + 1] + 0.0722 * c[i + 2]) / 255; if (lum < 0.12) dark++;
      }
      if (glow > 20 && dark / glow > 0.25) out.push({ level: 'warn', text: `${pct(dark / glow)} of the glowing area sits on a very dark base color. Roblox multiplies the glow by the color map, so it will barely light up there: paint a bright color under the glow.` });
    }
  } catch { /* the check is a nicety: an export never fails because of it */ }
  void RES;
  return out;
}
