// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

// The font list is rescanned at launch behind the saved one, and by hand (reloadFonts).
describe('font list', () => {
  it('shows the saved list at once, rescans at launch and reports new fonts', async () => {
    vi.resetModules();
    localStorage.setItem('vf.fonts.v2', JSON.stringify([{ family: 'Old Font', styles: ['Regular'] }]));
    (window as unknown as Record<string, unknown>).queryLocalFonts = async () => [{ family: 'Old Font', style: 'Regular' }, { family: 'New Font', style: 'Bold' }];
    const fonts = await import('../src/io/fonts');
    const heard = new Promise<string[]>((res) => fonts.onFontsChanged((f) => res(f.map((x) => x.family))));
    expect((await fonts.systemFonts()).map((f) => f.family)).toEqual(['Old Font']);
    expect(await heard).toEqual(['New Font', 'Old Font']);
    expect(JSON.parse(localStorage.getItem('vf.fonts.v2')!).length).toBe(2);
  });

  it('reloadFonts lists what is new', async () => {
    vi.resetModules();
    localStorage.setItem('vf.fonts.v2', JSON.stringify([{ family: 'A', styles: ['Regular'] }]));
    (window as unknown as Record<string, unknown>).queryLocalFonts = async () => [{ family: 'A', style: 'Regular' }];
    const fonts = await import('../src/io/fonts');
    await fonts.systemFonts();
    (window as unknown as Record<string, unknown>).queryLocalFonts = async () => [{ family: 'A', style: 'Regular' }, { family: 'B', style: 'Regular' }];
    expect((await fonts.reloadFonts()).added).toEqual(['B']);
  });
});
