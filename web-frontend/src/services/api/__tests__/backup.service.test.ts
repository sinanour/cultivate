import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackupService } from '../backup.service';

describe('BackupService.getOperation', () => {
  const respond = (status: number, body: unknown = {}) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };
  afterEach(() => vi.unstubAllGlobals());

  it('asks without a token, as the restore ends the session', async () => {
    const fetchMock = respond(200, { success: true, data: { id: 'op', state: 'RUNNING' } });
    expect(await BackupService.getOperation('op')).toEqual({ id: 'op', state: 'RUNNING' });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/backups\/operations\/op$/);
    expect(options.headers).toBeUndefined();
  });

  it('tells an unknown operation from a server that cannot answer', async () => {
    respond(404);
    expect(await BackupService.getOperation('op')).toBeNull();
    respond(502);
    await expect(BackupService.getOperation('op')).rejects.toThrow();
  });
});
