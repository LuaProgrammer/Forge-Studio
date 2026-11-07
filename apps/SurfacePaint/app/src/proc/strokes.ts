// Brush strokes on a Material Lab tile, kept as points (not pixels), so they build at any size and stay small in
// saved materials. Each stroke is drawn as round dabs (hardness, flow) into a coverage map; dabs near an edge are
// drawn again on the other side, so strokes cross the tile's edges seamlessly. Erase strokes take coverage away.
import * as THREE from 'three';
import { renderer, RT } from '../gl/gpu';

export interface TileStroke { r: number; hard: number; flow: number; erase?: boolean; pts: [number, number][] }

const MAXI = 8192;
const offs = new Float32Array(MAXI * 3);
const geo = new THREE.InstancedBufferGeometry();
geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
const iOff = new THREE.InstancedBufferAttribute(offs, 3); iOff.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('iOff', iOff);
const mat = new THREE.ShaderMaterial({
  vertexShader: `attribute vec3 iOff; varying vec2 vQ; void main(){ vQ = position.xy; vec2 p = iOff.xy + position.xy*iOff.z; gl_Position = vec4(p*2.0 - 1.0, 0.0, 1.0); }`,
  fragmentShader: `uniform float uHard, uFlow; varying vec2 vQ; void main(){ float d = length(vQ); if(d > 1.0) discard; float a = (1.0 - smoothstep(uHard, 1.0, d))*uFlow; gl_FragColor = vec4(a, a, a, a); }`,
  uniforms: { uHard: { value: 0.5 }, uFlow: { value: 1 } }, depthTest: false, depthWrite: false, transparent: true,
});
const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false;
const scene = new THREE.Scene(); scene.add(mesh);
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);

/** The dabs of a stroke, evenly spaced (a quarter of the radius apart), each also on the far side of a near edge. */
function dabs(s: TileStroke): number[] {
  const out: number[] = []; const step = Math.max(s.r * 0.25, 0.0005);
  const put = (x: number, y: number) => {
    x -= Math.floor(x); y -= Math.floor(y);
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
      const px = x + dx, py = y + dy; if (px < -s.r || px > 1 + s.r || py < -s.r || py > 1 + s.r) continue;
      out.push(px, py, s.r);
    }
  };
  const P = s.pts; if (!P.length) return out; put(P[0][0], P[0][1]);
  for (let i = 1; i < P.length; i++) {
    const [ax, ay] = P[i - 1], [bx, by] = P[i]; const len = Math.hypot(bx - ax, by - ay); const n = Math.floor(len / step);
    for (let k = 1; k <= n; k++) put(ax + ((bx - ax) * k) / Math.max(n, 1), ay + ((by - ay) * k) / Math.max(n, 1));
  }
  return out;
}
/** Draw strokes as coverage into `rt` (cleared first). */
export function drawStrokes(strokes: TileStroke[], rt: RT) {
  const keep = renderer.getRenderTarget(); const cc = renderer.getClearColor(new THREE.Color()); const ca = renderer.getClearAlpha();
  // cleared once here; each render below must add to what is there (with autoClear on, every stroke wiped the ones
  // before it, so only the last stroke stayed and an erase stroke had nothing left to take from)
  const ac = renderer.autoClear; renderer.autoClear = false;
  renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 1); renderer.clear();
  for (const s of strokes) {
    const d = dabs(s);
    // within a stroke the dabs do not build up (the strongest wins); erase strokes take away
    mat.blending = THREE.CustomBlending; mat.blendEquation = s.erase ? THREE.ReverseSubtractEquation : THREE.MaxEquation;
    mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.OneFactor; mat.blendEquationAlpha = mat.blendEquation; mat.blendSrcAlpha = THREE.OneFactor; mat.blendDstAlpha = THREE.OneFactor;
    mat.uniforms.uHard.value = Math.min(0.99, s.hard); mat.uniforms.uFlow.value = s.flow;
    for (let o = 0; o < d.length; o += MAXI * 3) {
      const part = d.slice(o, o + MAXI * 3); offs.set(part); iOff.needsUpdate = true; iOff.addUpdateRange?.(0, part.length);
      geo.instanceCount = part.length / 3;
      renderer.render(scene, cam);
    }
  }
  renderer.setRenderTarget(keep); renderer.setClearColor(cc, ca); renderer.autoClear = ac;
}
