// Image layers: crop on each side and VectorForge's picture adjustments, as keyframable properties.
import { describe, expect, it } from 'vitest';
import { newLayer } from '@forge/motion/core/model/project';
import { IMAGE_ADJUST, IMAGE_CROP, layerPropNames } from '@forge/motion/core/model/schema';
import { imageAdjust, imageCrop } from '@forge/motion/render/image';

describe('image layers', () => {
  it('have crop and adjustment properties, all starting at 0', () => {
    const L: any = newLayer('image', { asset: 'none' });
    const names = layerPropNames(L);
    for (const n of [...IMAGE_CROP, ...IMAGE_ADJUST]) { expect(names).toContain(n); expect(L.props[n].v).toBe(0); }
    expect(IMAGE_ADJUST).toContain('imgExposure');
    expect(IMAGE_ADJUST).toContain('imgVignette');
  });
  it('crop keeps what is left of the picture, never less than a sliver', () => {
    expect(imageCrop({ imgCropL: 10, imgCropT: 0, imgCropR: 20, imgCropB: 50 })).toEqual({ x: 0.1, y: 0, w: expect.closeTo(0.7, 6), h: 0.5 });
    const c = imageCrop({ imgCropL: 80, imgCropR: 80 });
    expect(c.w).toBeGreaterThan(0);
    expect(c.x + c.w).toBeLessThanOrEqual(1);
  });
  it('passes on only the adjustments that are on, within their ranges', () => {
    expect(imageAdjust({ imgExposure: 0, imgContrast: 30, imgHue: 400 })).toEqual({ contrast: 30, hue: 180 });
  });
});
