import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FACES, anglesOf, faceAngles, faceOf, modelQuat, nearTurn } from '../src/model3d/orient';
import { newLayer } from '@forge/motion/core/model/project';
import { layerPropNames } from '@forge/motion/core/model/schema';

const same = (a: THREE.Quaternion, b: THREE.Quaternion) => Math.abs(a.dot(b)) > 0.9999;

describe('3D model orientation', () => {
  it('reads back the angles it was given, full turns and all', () => {
    for (const a of [{ rotX: 20, rotY: 30, rotZ: 10 }, { rotX: -40, rotY: 725, rotZ: -370 }, { rotX: 60, rotY: -200, rotZ: 45 }]) {
      const b = anglesOf(modelQuat(a), a);
      expect(b.rotX).toBeCloseTo(a.rotX, 1); expect(b.rotY).toBeCloseTo(a.rotY, 1); expect(b.rotZ).toBeCloseTo(a.rotZ, 1);
    }
  });
  it('turning over the top keeps going instead of jumping', () => {
    let prev = { rotX: 80, rotY: 400, rotZ: 0 };
    for (let x = 81; x <= 110; x++) {
      const next = anglesOf(modelQuat({ rotX: x, rotY: 400, rotZ: 0 }), prev);
      expect(same(modelQuat(next), modelQuat({ rotX: x, rotY: 400, rotZ: 0 }))).toBe(true);
      expect(Math.abs(next.rotY - prev.rotY) + Math.abs(next.rotZ - prev.rotZ) + Math.abs(next.rotX - prev.rotX)).toBeLessThan(5);
      prev = next;
    }
  });
  it('knows its faces and eases to them on the current turn', () => {
    for (const f of FACES) expect(faceOf(f.a)).toBe(f.id);
    expect(faceOf({ rotX: 0, rotY: 720, rotZ: 0 })).toBe('front');
    expect(faceOf({ rotX: 3, rotY: 10, rotZ: 0 })).toBeNull();
    expect(faceAngles('back', { rotX: 0, rotY: 700, rotZ: 0 })).toEqual({ rotX: 0, rotY: 720 + 180 - 360, rotZ: 0 });
    expect(nearTurn(10, 725)).toBe(730);
  });
  it('the axis faces point that axis at the viewer', () => {
    const toward = (id: string, axis: THREE.Vector3) => axis.applyQuaternion(modelQuat(FACES.find(f => f.id === id)!.a)).z;
    expect(toward('right', new THREE.Vector3(1, 0, 0))).toBeCloseTo(1);
    expect(toward('left', new THREE.Vector3(-1, 0, 0))).toBeCloseTo(1);
    expect(toward('top', new THREE.Vector3(0, 1, 0))).toBeCloseTo(1);
    expect(toward('bottom', new THREE.Vector3(0, -1, 0))).toBeCloseTo(1);
    expect(toward('back', new THREE.Vector3(0, 0, -1))).toBeCloseTo(1);
  });
  it('model layers get the new properties', () => {
    const L = newLayer('model', { look: 'original' });
    for (const n of ['rimLight', 'reflect', 'exposure', 'modelShadow', 'modelWire', 'clayShine', 'clayMetal', 'clipOffset']) {
      expect(layerPropNames(L)).toContain(n);
      expect(L.props[n]).toBeTruthy();
    }
  });
});
