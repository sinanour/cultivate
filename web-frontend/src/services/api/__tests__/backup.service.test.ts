import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../auth/auth.service';
import { BackupService } from '../backup.service';

describe('BackupService files', () => {
  const respond = (...responses: Response[]) => {
    const fetchMock = vi.fn();
    responses.forEach((response) => fetchMock.mockResolvedValueOnce(response));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  // jsdom's Blob has no text()
  const readText = (blob: Blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  const refreshToken = vi.spyOn(AuthService, 'refreshToken');
  vi.spyOn(AuthService, 'getStoredTokens').mockReturnValue({ accessToken: 'token', refreshToken: 'refresh' });
  beforeEach(() => refreshToken.mockReset().mockResolvedValue(undefined as never));
  afterEach(() => vi.unstubAllGlobals());

  it('downloads a backup with the session token, not in the address', async () => {
    const fetchMock = respond(new Response('content'));
    const blob = await BackupService.downloadBackup('b 1');
    expect(await readText(blob)).toBe('content');
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/backups\/b%201\/archive$/);
    expect(options.headers).toEqual({ Authorization: 'Bearer token' });
  });

  it('renews an expired session, and passes on why a download was refused', async () => {
    const fetchMock = respond(json(401, {}), json(409, { code: 'BACKUP_DAMAGED', message: 'The backup is damaged' }));
    await expect(BackupService.downloadBackup('b1')).rejects.toThrow('The backup is damaged');
    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uploads the file as it is, with a type the server accepts', async () => {
    const fetchMock = respond(json(201, { success: true, data: { id: 'b1' } }));
    const { signal } = new AbortController();
    expect(await BackupService.importBackup(new File(['content'], 'b.tar.gz', { type: 'application/x-compressed' }), signal)).toEqual({ id: 'b1' });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/backups\/import$/);
    expect(options).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/gzip', Authorization: 'Bearer token' }, signal });
    expect(options.body).toBeInstanceOf(Blob);
    expect(options.body.size).toBe(7);
  });

  it('sends the whole file again after renewing the session', async () => {
    const fetchMock = respond(json(401, {}), json(201, { success: true, data: { id: 'b1' } }));
    await BackupService.importBackup(new File(['content'], 'b.tar.gz'));
    expect(fetchMock.mock.calls.map(([, options]) => options.body.size)).toEqual([7, 7]);
  });
});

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
