// @vitest-environment happy-dom
// The update button: it reads the list as it is now, falls back to the plain file, and only shows for something newer.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { updateNotice } from '@forge/controls/updates';

const list = (version: string) => ({ ok: true, json: async () => ({ tag: 't', apps: { VectorForge: { version } }, news: [] }) });
const notice = (toast = vi.fn()) => ({ toast, ...updateNotice({ app: 'VectorForge', version: '1.2.0', get: () => ({}), set: () => undefined, open: () => true, toast }) });
afterEach(() => { vi.unstubAllGlobals(); });
describe('update notice', () => {
  it('asks GitHub’s API first, where a new release shows at once', async () => {
    const f = vi.fn(async (_url: string) => list('1.2.1')); vi.stubGlobal('fetch', f);
    const n = notice(); await n.check();
    expect(f).toHaveBeenCalledTimes(1); expect(f.mock.calls[0][0]).toContain('api.github.com');
    expect(n.el.hidden).toBe(false); expect(n.el.textContent).toBe('Update 1.2.1');
  });
  it('reads the plain file when the API says no, and says so when neither answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('api.') ? { ok: false, status: 403 } : list('1.2.0'))));
    const n = notice(); await n.check(true);
    expect(n.el.hidden).toBe(true); expect(n.toast).toHaveBeenCalledWith('VectorForge 1.2.0 is the newest version');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); })); await n.check(true);
    expect(n.toast.mock.calls[1][0]).toContain('could not be reached');
  });
});
