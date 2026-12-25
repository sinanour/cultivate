import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { BackupStore } from '../../../services/backup/backup-store';
import { BackupKind, BackupManifest, Cell, RowBatches, TableSource } from '../../../services/backup/backup.types';

const NOW = new Date('2026-12-25T10:20:30.456Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const about = { engine: { name: 'postgresql', version: '16.1' }, migrations: ['1_init'] };

async function* rows(...batch: Cell[][]): RowBatches & AsyncGenerator<Cell[][]> {
    yield batch;
}

const people = (): TableSource => ({
    name: 'people',
    columns: [{ name: 'id', type: 'string', nullable: false, nativeType: 'text' }],
    rows: rows(['a'], ['b']),
});

describe('BackupStore', () => {
    let directory: string;
    let store: BackupStore;

    const create = (kind: BackupKind = 'MANUAL', now = NOW): Promise<BackupManifest> =>
        store.create({ kind, createdBy: 'admin@example.com', now }, async (add) => {
            await add(people());
            return about;
        });

    beforeEach(async () => {
        directory = await mkdtemp(path.join(tmpdir(), 'cultivate-store-'));
        store = new BackupStore(path.join(directory, 'volume'));
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });
    afterEach(async () => {
        jest.restoreAllMocks();
        await rm(directory, { recursive: true, force: true });
    });

    describe('backups', () => {
        it('writes a directory with a manifest and a file per table', async () => {
            const manifest = await create();
            expect(manifest).toMatchObject({
                formatVersion: 1, kind: 'MANUAL', createdAt: NOW.toISOString(), createdBy: 'admin@example.com', ...about,
                tables: [{ name: 'people', file: 'tables/people.parquet', rows: 2, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }],
            });
            expect(manifest.id).toMatch(/^20261225T102030Z-manual-[0-9a-f]{8}$/);
            const onDisk = JSON.parse(await readFile(path.join(store.directory, manifest.id, 'manifest.json'), 'utf8'));
            expect(onDisk).toEqual(manifest);
            expect(await store.get(manifest.id)).toEqual(manifest);
        });

        it('lets only the owner read them', async () => {
            const { id } = await create();
            const mode = async (...parts: string[]) => (await stat(path.join(store.directory, id, ...parts))).mode & 0o777;
            expect(await mode()).toBe(0o700);
            expect(await mode('manifest.json')).toBe(0o600);
            expect(await mode('tables', 'people.parquet')).toBe(0o600);
        });

        it('leaves nothing behind when a backup fails', async () => {
            await expect(
                store.create({ kind: 'MANUAL', createdBy: null }, async (add) => {
                    await add(people());
                    throw new Error('connection lost');
                })
            ).rejects.toThrow('connection lost');
            expect(await readdir(store.directory)).toEqual([]);
        });

        it('lists nothing before there is a volume', async () => {
            expect(await store.list()).toEqual([]);
        });

        it('lists the newest first, and only whole backups', async () => {
            const older = await create('SCHEDULED', daysAgo(1));
            const newer = await create('PRE_RESTORE');
            await mkdir(path.join(store.directory, '.tmp-20261225T000000Z-manual-00000000'));
            await mkdir(path.join(store.directory, '20261225T000000Z-manual-00000000'));
            await mkdir(path.join(store.directory, 'lost+found'));
            expect((await store.list()).map((b) => b.id)).toEqual([newer.id, older.id]);
        });

        it('removes interrupted backups, and nothing else, when cleaning up', async () => {
            const { id } = await create();
            await store.writeSettings({ enabled: true, frequency: 'DAILY', hour: 3, timeZone: 'Asia/Tokyo', retentionDays: 3 });
            await mkdir(path.join(store.directory, '.tmp-20261225T000000Z-manual-00000000', 'tables'), { recursive: true });
            await store.cleanUp();
            expect((await readdir(store.directory)).sort()).toEqual([id, 'settings.json']);
        });

        it('deletes a backup', async () => {
            const { id } = await create();
            await store.delete(id);
            expect(await readdir(store.directory)).toEqual([]);
            await expect(store.delete(id)).rejects.toMatchObject({ statusCode: 404 });
        });

        it.each(['..', '../volume', '.', '', 'settings.json', '20261225T102030Z-manual-abcd1234/../..'])('does not take %p for a backup', async (id) => {
            await create();
            await expect(store.get(id)).rejects.toMatchObject({ statusCode: 404 });
            await expect(store.delete(id)).rejects.toMatchObject({ statusCode: 404 });
            expect(await store.list()).toHaveLength(1);
        });
    });

    describe('reading for a restore', () => {
        it('returns the rows that were written', async () => {
            const manifest = await create();
            await store.verify(manifest);
            const read: Cell[][] = [];
            for await (const batch of store.tables(manifest)[0].rows()) read.push(...batch);
            expect(read).toEqual([['a'], ['b']]);
        });

        it('notices a changed file and a missing one', async () => {
            const manifest = await create();
            const file = path.join(store.directory, manifest.id, 'tables/people.parquet');
            const bytes = await readFile(file);
            bytes[10] ^= 1;
            await writeFile(file, bytes);
            await expect(store.verify(manifest)).rejects.toThrow(/damaged: the file of table people is not as it was written/);
            await rm(file);
            await expect(store.verify(manifest)).rejects.toThrow(/damaged: the file of table people is missing/);
        });

        it('notices a wrong number of rows', async () => {
            const manifest = await create();
            manifest.tables[0].rows = 3;
            const read = async () => {
                for await (const _ of store.tables(manifest)[0].rows());
            };
            await expect(read()).rejects.toThrow('table people has 2 rows instead of 3');
        });

        it('does not read files outside the backup', async () => {
            const manifest = await create();
            manifest.tables[0].file = '../../secret';
            await expect(store.verify(manifest)).rejects.toThrow('outside it');
        });
    });

    describe('retention', () => {
        it('deletes expired backups of every kind', async () => {
            const kept = [await create('SCHEDULED', NOW), await create('MANUAL', daysAgo(6.9))];
            const expired = [await create('MANUAL', daysAgo(7.1)), await create('PRE_RESTORE', daysAgo(8)), await create('SCHEDULED', daysAgo(30))];
            expect(await store.prune(7, NOW)).toEqual(expired.map((b) => b.id));
            expect((await store.list()).map((b) => b.id)).toEqual(kept.map((b) => b.id));
        });

        it('keeps the newest backup however old it is', async () => {
            const newest = await create('SCHEDULED', daysAgo(100));
            await create('SCHEDULED', daysAgo(101));
            await store.prune(7, NOW);
            expect((await store.list()).map((b) => b.id)).toEqual([newest.id]);
        });
    });

    describe('policy', () => {
        it('is daily with 7 days of retention until changed', async () => {
            expect(await store.readSettings()).toEqual({ enabled: true, frequency: 'DAILY', hour: 0, timeZone: 'UTC', retentionDays: 7 });
        });

        it('is kept on the volume', async () => {
            await store.writeSettings({ enabled: false, frequency: 'HOURLY', hour: 3, timeZone: 'Asia/Tokyo', retentionDays: 30 });
            await store.writeSettings({ enabled: false, frequency: 'WEEKLY', hour: 3, timeZone: 'Asia/Tokyo', retentionDays: 60 });
            expect(await new BackupStore(store.directory).readSettings()).toEqual({ enabled: false, frequency: 'WEEKLY', hour: 3, timeZone: 'Asia/Tokyo', retentionDays: 60 });
        });

        it('may be from before it had an hour', async () => {
            await mkdir(store.directory);
            await writeFile(path.join(store.directory, 'settings.json'), '{"enabled":true,"frequency":"DAILY","retentionDays":60}');
            expect(await store.readSettings()).toEqual({ enabled: true, frequency: 'DAILY', hour: 0, timeZone: 'UTC', retentionDays: 60 });
        });

        it('is not replaced by the default when it cannot be read', async () => {
            await mkdir(store.directory);
            await writeFile(path.join(store.directory, 'settings.json'), '{"enabled": true');
            await expect(store.readSettings()).rejects.toThrow('cannot be read');
        });
    });
});
