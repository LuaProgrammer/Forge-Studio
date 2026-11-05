// Camera presets, like Substance's: named views of the model saved in the project. They are kept in the model's own
// coordinates (the mesh file's units), so they still fit when the project is opened again, and Library thumbnails can
// be drawn through one of a sample project's cameras (library/previewmodels.ts).
import * as THREE from 'three';
import { S } from '../core/state';
import { M } from '../core/model';
import { modelMesh, requestRender } from '../core/core';
import { camera, controls } from './viewport';
import { bus } from '../util';

export interface CameraPreset { name: string; pos: [number, number, number]; target: [number, number, number]; fov: number }

/** The current project's presets. */
export const cameraPresets = (): CameraPreset[] => ((S as any).cameras ||= []);
export function setCameraPresets(list: any) {
  (S as any).cameras = Array.isArray(list) ? list.filter(validPreset).map((p: any) => ({ name: String(p.name), pos: [...p.pos], target: [...p.target], fov: +p.fov || 38 })) : [];
  bus.emit('cameras');
}
export function validPreset(p: any): p is CameraPreset {
  const v3 = (a: any) => Array.isArray(a) && a.length === 3 && a.every((x: any) => Number.isFinite(+x));
  return !!p && typeof p.name === 'string' && v3(p.pos) && v3(p.target);
}

const toLocal = (v: THREE.Vector3) => { modelMesh.updateMatrixWorld(true); return modelMesh.worldToLocal(v.clone()).toArray() as [number, number, number]; };
const toWorld = (a: number[]) => { modelMesh.updateMatrixWorld(true); return modelMesh.localToWorld(new THREE.Vector3(a[0], a[1], a[2])); };

/** The current view as a preset (model coordinates). */
export function currentView(name: string): CameraPreset {
  return { name, pos: toLocal(camera.position), target: toLocal(controls.target), fov: camera.fov };
}
/** Save the current view under a name (replacing a preset of the same name). */
export function saveCameraPreset(name: string) {
  if (!M.model) return;
  const list = cameraPresets(); const p = currentView(name.trim() || 'Camera');
  const i = list.findIndex((x) => x.name === p.name);
  if (i >= 0) list[i] = p; else list.push(p);
  S.dirty = true; bus.emit('cameras');
}
export function deleteCameraPreset(name: string) {
  const list = cameraPresets(); const i = list.findIndex((x) => x.name === name); if (i < 0) return;
  list.splice(i, 1); S.dirty = true; bus.emit('cameras');
}
export function renameCameraPreset(from: string, to: string) {
  const list = cameraPresets(); const p = list.find((x) => x.name === from); to = to.trim();
  if (!p || !to || to === from) return;
  const clash = list.findIndex((x) => x.name === to); if (clash >= 0) list.splice(clash, 1);
  p.name = to; S.dirty = true; bus.emit('cameras');
}

let anim = 0;
/** Fly the 3D view to a preset (a short glide; instant with `instant`). */
export function applyCameraPreset(p: CameraPreset, instant = false) {
  if (!M.model) return;
  const pos = toWorld(p.pos), tgt = toWorld(p.target);
  const p0 = camera.position.clone(), t0 = controls.target.clone(), f0 = camera.fov, f1 = p.fov || camera.fov;
  cancelAnimationFrame(anim);
  const set = (k: number) => {
    camera.position.lerpVectors(p0, pos, k); controls.target.lerpVectors(t0, tgt, k); camera.fov = f0 + (f1 - f0) * k;
    camera.near = 0.01; camera.far = 100; camera.updateProjectionMatrix(); controls.update(); requestRender();
  };
  if (instant) { set(1); return; }
  const start = performance.now(), dur = 260;
  const step = (now: number) => { const t = Math.min(1, (now - start) / dur); set(1 - Math.pow(1 - t, 3)); if (t < 1) anim = requestAnimationFrame(step); };
  anim = requestAnimationFrame(step);
}
