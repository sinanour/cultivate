import { execFileSync } from 'child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { PassThrough, Readable, Writable } from 'stream';
import { gunzipSync, gzipSync } from 'zlib';
import { DEFAULT_MAX_ARCHIVE_BYTES, parseMaxArchiveBytes } from '../../../services/backup/backup-archive';
import { BackupStore } from '../../../services/backup/backup-store';
import { BackupKind, BackupManifest, Cell, RowBatches, StoredBackup } from '../../../services/backup/backup.types';
import { ArchiveEntry, archiveOf, entriesOf, exported } from '../../helpers/backup-archive.helper';

const NOW = new Date('2026-12-25T10:20:30.456Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const PEOPLE = 'tables/people.parquet';
const INVALID = { code: 'INVALID_BACKUP_ARCHIVE', statusCode: 400 };

async function* rows(...batch: Cell[][]): RowBatches & AsyncGenerator<Cell[][]> {
    yield batch;
}

async function create(store: BackupStore, kind: BackupKind = 'MANUAL', now = NOW): Promise<BackupManifest> {
    const column = { type: 'string', nullable: false, nativeType: 'text' } as const;
    return store.create({ kind, createdBy: 'them@example.com', now }, async (add) => {
        await add({ name: 'people', columns: [{ name: 'id', ...column }], rows: rows(['a'], ['b']) });
        await add({ name: 'odd name/é', columns: [{ name: 'x', ...column }], rows: rows() });
        return { engine: { name: 'postgresql', version: '16.1' }, migrations: ['1_init'] };
    });
}

describe('Backup archives', () => {
    let directory: string;
    let source: BackupStore;
    let target: BackupStore;
    let manifest: BackupManifest;
    let archive: Buffer;
    let entries: ArchiveEntry[];

    const importInto = (store: BackupStore, content: Buffer, now = NOW) => store.import(Readable.from([content]), 'us@example.com', now);
    const volume = () => readdir(target.directory).catch(() => []);

    beforeEach(async () => {
        directory = await mkdtemp(path.join(tmpdir(), 'cultivate-archive-'));
        source = new BackupStore(path.join(directory, 'source'));
        target = new BackupStore(path.join(directory, 'target'));
        manifest = await create(source);
        archive = await exported(source, manifest);
        entries = await entriesOf(archive) as ArchiveEntry[];
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });
    afterEach(async () => {
        jest.restoreAllMocks();
        await rm(directory, { recursive: true, force: true });
    });

    describe('export', () => {
        it('is a tarball of the backup directory, with the manifest first', async () => {
            expect(entries.map((e) => e.name)).toEqual([
                `${manifest.id}/manifest.json`, `${manifest.id}/${PEOPLE}`, `${manifest.id}/${manifest.tables[1].file}`,
            ]);
            for (const { name, content } of entries) expect(content).toEqual(await readFile(path.join(source.directory, name)));
        });

        it('can be extracted onto a volume with tar', async () => {
            const file = path.join(directory, 'backup.tar.gz');
            await writeFile(file, archive);
            await mkdir(target.directory);
            execFileSync('tar', ['-xzf', file, '-C', target.directory]);
            const [backup] = await target.list();
            expect(backup).toEqual(manifest);
            await target.verify(backup);
        });

        it('fails when a file is missing or the destination goes away, instead of hanging', async () => {
            const closed = new Writable({ write: (_chunk, _encoding, callback) => callback(new Error('gone')) });
            await expect(source.export(manifest, closed)).rejects.toThrow('gone');
            await rm(path.join(source.directory, manifest.id, PEOPLE));
            await expect(exported(source, manifest)).rejects.toThrow('ENOENT');
        });
    });

    describe('import', () => {
        it('adds the backup as it was, and says that it was imported', async () => {
            const imported = { at: NOW.toISOString(), by: 'us@example.com' };
            expect(await importInto(target, archive)).toEqual({ ...manifest, imported });
            expect(await volume()).toEqual([manifest.id]);
            expect(await target.list()).toEqual([{ ...manifest, imported }]);

            const [backup] = await target.list();
            await target.verify(backup);
            const read: Cell[][] = [];
            for await (const batch of target.tables(backup)[0].rows()) read.push(...batch);
            expect(read).toEqual([['a'], ['b']]);
            const [original, copy] = await Promise.all([source, target].map((s) => readFile(path.join(s.directory, manifest.id, 'manifest.json'))));
            expect(copy).toEqual(original);
        });

        it('lets only the owner read it, whatever the archive says', async () => {
            await importInto(target, await archiveOf(entries.map((e) => ({ ...e, mode: 0o777, uid: 0 }))));
            const mode = async (...parts: string[]) => (await stat(path.join(target.directory, manifest.id, ...parts))).mode & 0o777;
            expect(await mode()).toBe(0o700);
            expect(await mode('tables')).toBe(0o700);
            for (const file of ['manifest.json', 'import.json', PEOPLE]) expect(await mode(file)).toBe(0o600);
        });

        it('takes an upload in pieces of any size', async () => {
            const pieces = Array.from({ length: archive.length }, (_, i) => archive.subarray(i, i + 1));
            await target.import(Readable.from(pieces), 'us@example.com');
            expect(await target.list()).toHaveLength(1);
        });

        it.each([['.', 'the volume'], ['./', 'paths starting with ./']])('takes what tar makes of a backup on the volume (%s, %s)', async (prefix) => {
            const name = prefix === './' ? `./${manifest.id}` : manifest.id;
            const made = execFileSync('tar', ['-czf', '-', '-C', source.directory, name]);
            await importInto(target, made);
            expect((await target.list()).map((b) => b.id)).toEqual([manifest.id]);
        });

        it('can be exported and imported again; whose import it was is not passed on', async () => {
            const backup = await importInto(target, archive);
            const again = await exported(target, backup);
            expect((await entriesOf(again)).map((e) => e.name)).toEqual(entries.map((e) => e.name));

            // By hand, import.json comes along
            const byHand = execFileSync('tar', ['-czf', '-', '-C', target.directory, manifest.id]);
            expect((await entriesOf(byHand)).map((e) => e.name)).toContain(`${manifest.id}/import.json`);
            const third = new BackupStore(path.join(directory, 'third'));
            const { imported } = await third.import(Readable.from([byHand]), 'third@example.com', daysAgo(-1));
            expect(imported).toEqual({ at: daysAgo(-1).toISOString(), by: 'third@example.com' });
            expect((await third.list())[0].imported).toEqual(imported);
        });

        it('refuses a backup that is there already, and leaves that one alone', async () => {
            await importInto(target, archive);
            const before = await readFile(path.join(target.directory, manifest.id, 'import.json'));
            await expect(importInto(target, archive, daysAgo(-1))).rejects.toMatchObject({ code: 'BACKUP_EXISTS', statusCode: 409 });
            await expect(importInto(source, archive)).rejects.toMatchObject({ code: 'BACKUP_EXISTS' });
            expect(await volume()).toEqual([manifest.id]);
            expect(await readFile(path.join(target.directory, manifest.id, 'import.json'))).toEqual(before);
        });

        it('adds a backup once when it is imported twice at the same time', async () => {
            const results = await Promise.allSettled([importInto(target, archive), importInto(target, archive)]);
            expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
            expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'BACKUP_EXISTS' } });
            expect(await volume()).toEqual([manifest.id]);
        });

        it('deletes what it has when the upload stops', async () => {
            const upload = new PassThrough();
            const result = target.import(upload, 'us@example.com');
            upload.write(archive.subarray(0, archive.length - 40));
            while ((await volume()).length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
            expect((await target.list())).toEqual([]);
            upload.destroy(Object.assign(new Error('interrupted'), { code: 'ECONNRESET' }));
            await expect(result).rejects.toThrow('interrupted');
            expect(await volume()).toEqual([]);
        });

        it('leaves the remains of an import that a crash ended to the next start', async () => {
            await mkdir(path.join(target.directory, '.tmp-import-0011223344556677', 'tables'), { recursive: true });
            expect(await target.list()).toEqual([]);
            await target.cleanUp();
            expect(await volume()).toEqual([]);
        });
    });

    describe('import refuses, leaving nothing behind,', () => {
        const named = (name: string, content: Buffer | string = 'x'): ArchiveEntry => ({ name, content });
        const inBackup = (file: string) => `${manifest.id}/${file}`;
        const without = (file: string) => entries.filter((e) => e.name !== inBackup(file));
        /** The archive with another manifest. */
        const withManifestText = (text: string) => archiveOf([named(inBackup('manifest.json'), text), ...without('manifest.json')]);
        const withManifest = (change: (m: BackupManifest) => unknown) => {
            const changed = structuredClone(manifest);
            change(changed);
            return withManifestText(JSON.stringify(changed));
        };
        const flipped = (content: Buffer, at: number) => {
            const copy = Buffer.from(content);
            copy[at] ^= 1;
            return copy;
        };

        const cases: Array<[what: string, make: () => Buffer | Promise<Buffer>, message: RegExp]> = [
            ['an empty file', () => Buffer.alloc(0), /missing or damaged|no manifest/],
            ['a file of another kind', () => Buffer.from('name,email\nA,a@example.com\n'), /not a gzipped tarball/],
            ['a tarball that is not compressed', () => gunzipSync(archive), /not a gzipped tarball/],
            ['a compressed file that is not a tarball', () => gzipSync(Buffer.alloc(5000, 'x')), /not a gzipped tarball/],
            ['a file that was cut off', () => archive.subarray(0, archive.length - 20), /missing or damaged/],
            ['a tarball that was cut off before it was compressed', () => gzipSync(gunzipSync(archive).subarray(0, 700)), /missing or damaged/],
            ['a damaged file', () => flipped(archive, archive.length - 6), /missing or damaged/],
            ['an empty tarball', () => archiveOf([]), /no manifest/],
            ['a tarball without a manifest', () => archiveOf(without('manifest.json')), /no manifest/],
            ['a missing table', () => archiveOf(without(PEOPLE)), /file of table people is missing/],
            ['a file the manifest does not name', () => archiveOf([...entries, named(inBackup('tables/extra.parquet'))]), /does not name: tables\/extra\.parquet/],
            ['a file of another kind in the backup', () => archiveOf([...entries, named(inBackup('run.sh'))]), /no backup has: .*run\.sh/],
            ['the policy', () => archiveOf([...entries, named('settings.json', '{}')]), /no backup has: "settings\.json"/],
            ['a second backup', () => archiveOf([...entries, named('20261224T000000Z-manual-00000000/manifest.json')]), /more than one backup/],
            ['the same table twice', () => archiveOf([...entries, entries[1]]), /people\.parquet" twice/],
            ['a second manifest', () => archiveOf([...entries, entries[0]]), /manifest\.json" twice/],
            ['a path to a parent directory', () => archiveOf([...entries, named('../evil.parquet')]), /no backup has/],
            ['a path out of the tables', () => archiveOf([...entries, named(inBackup('tables/../../evil.parquet'))]), /no backup has/],
            ['an absolute path', () => archiveOf([...entries, named('/tmp/evil/tables/evil.parquet')]), /no backup has/],
            ['a backup named ..', () => archiveOf([named('../manifest.json', '{}')]), /no backup has/],
            ['a symbolic link', () => archiveOf([...entries, { name: inBackup('tables/link.parquet'), type: 'symlink', linkname: '/etc/passwd' }]), /no backup has/],
            ['a hard link', () => archiveOf([...entries, { name: inBackup('tables/link.parquet'), type: 'link', linkname: inBackup(PEOPLE) }]), /no backup has/],
            ['a device', () => archiveOf([...entries, { name: inBackup('tables/dev.parquet'), type: 'character-device' }]), /no backup has/],
            ['a link instead of a directory', () => archiveOf([{ name: inBackup('tables'), type: 'symlink', linkname: '/tmp' }, ...entries]), /no backup has/],
            ['too many files', () => archiveOf([...entries, ...Array.from({ length: 1000 }, (_, i) => named(inBackup(`tables/t${i}.parquet`), ''))]), /more than 1000 files/],
            ['a manifest that is too large', () => archiveOf([named(inBackup('manifest.json'), Buffer.alloc(10 * 1024 * 1024 + 1))]), /manifest is too large/],
            ['a manifest that is not JSON', () => withManifestText('{"id":'), /manifest cannot be read/],
            ['a manifest that is null', () => withManifestText('null'), /manifest is wrong/],
            ['a manifest without a needed field', () => withManifest((m) => delete (m as Partial<BackupManifest>).engine), /manifest is wrong: engine/],
            ['a manifest of a newer format', () => withManifestText('{"formatVersion":2}'), /newer version of Cultivate/],
            ['a manifest of another backup', () => withManifest((m) => (m.id = '20261224T000000Z-manual-00000000')), /of another backup/],
            ['an ID that is no ID', () => withManifest((m) => (m.id = '..')), /manifest is wrong: id/],
            ['no tables', () => withManifest((m) => (m.tables = [])), /manifest is wrong: tables/],
            ['no migrations', () => withManifest((m) => (m.migrations = [])), /manifest is wrong: migrations/],
            ['an unknown column type', () => withManifest((m) => (m.tables[0].columns[0].type = 'money' as never)), /manifest is wrong: tables\.0\.columns\.0\.type/],
            ['a table that is in the manifest twice', () => withManifest((m) => m.tables.push(m.tables[0])), /table twice/],
            ['one file for two tables', () => withManifest((m) => m.tables.push({ ...m.tables[0], name: 'again' })), /file of table again twice/],
            ['a table outside the backup', () => withManifest((m) => (m.tables[0].file = '../../other')), /file of table people is missing/],
            ['a wrong size', () => withManifest((m) => (m.tables[0].bytes += 1)), /damaged: the file of table people/],
            ['a wrong number of rows', () => withManifest((m) => (m.tables[0].rows = 3)), /does not have the columns and rows/],
            ['a wrong column', () => withManifest((m) => (m.tables[0].columns[0].name = 'name')), /does not have the columns and rows/],
            ['a column the manifest does not have', () => withManifest((m) => m.tables[0].columns.push({ ...m.tables[0].columns[0], name: 'more' })), /does not have the columns and rows/],
            ['a changed table', () => archiveOf(entries.map((e, i) => (i === 1 ? { ...e, content: flipped(e.content as Buffer, 10) } : e))), /damaged: the file of table people/],
            ['a table that is not Parquet', async () => {
                const content = Buffer.from('not parquet, but the checksum is right');
                const { createHash } = await import('crypto');
                const changed = structuredClone(manifest);
                Object.assign(changed.tables[0], { bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') });
                return archiveOf([named(inBackup('manifest.json'), JSON.stringify(changed)), named(inBackup(PEOPLE), content), entries[2]]);
            }, /table people is not a Parquet file/],
        ];

        it.each(cases)('%s', async (_what, make, message) => {
            // Next to another backup and the policy, which must stay as they are
            const own = await create(target, 'SCHEDULED');
            const settings = { enabled: true, frequency: 'WEEKLY', hour: 3, timeZone: 'UTC', retentionDays: 9 } as const;
            await target.writeSettings(settings);

            const refused = importInto(target, await make());
            await expect(refused).rejects.toMatchObject(INVALID);
            await expect(refused).rejects.toThrow(message);
            expect((await volume()).sort()).toEqual([own.id, 'settings.json']);
            expect(await target.readSettings()).toEqual(settings);
            expect((await readdir(directory)).sort()).toEqual(['source', 'target']);
        });

        it('one that is too large, as uploaded or as extracted', async () => {
            const TOO_LARGE = { code: 'BACKUP_TOO_LARGE', statusCode: 413 };
            const small = new BackupStore(target.directory, archive.length - 1);
            await expect(importInto(small, archive)).rejects.toMatchObject(TOO_LARGE);

            // 50 MB of zeros are 50 KB in the file
            const bomb = await archiveOf([entries[0], named(inBackup(PEOPLE), Buffer.alloc(50 * 1024 * 1024))]);
            expect(bomb.length).toBeLessThan(100 * 1024);
            await expect(importInto(new BackupStore(target.directory, 1024 * 1024), bomb)).rejects.toMatchObject(TOO_LARGE);
            expect(await volume()).toEqual([]);
        });
    });

    describe('retention of imported backups', () => {
        it('counts from the import, not from when they were taken', async () => {
            const old = await create(source, 'MANUAL', daysAgo(100));
            await importInto(target, await exported(source, old), daysAgo(3));
            const own = await create(target, 'SCHEDULED');
            expect(await target.prune(7, NOW)).toEqual([]);
            expect(await target.prune(7, daysAgo(-5))).toEqual([old.id]);
            expect((await target.list()).map((b) => b.id)).toEqual([own.id]);
        });

        it('keeps the newest backup taken here, even if an imported one is newer', async () => {
            const own: StoredBackup = await create(target, 'SCHEDULED', daysAgo(30));
            await create(target, 'SCHEDULED', daysAgo(31));
            await importInto(target, archive, daysAgo(20));
            await target.prune(7, NOW);
            expect((await target.list()).map((b) => b.id)).toEqual([manifest.id, own.id]);
        });
    });
});

describe('parseMaxArchiveBytes', () => {
    it('reads megabytes, with a default', () => {
        expect(parseMaxArchiveBytes('20')).toBe(20 * 1024 * 1024);
        expect(parseMaxArchiveBytes('0.5')).toBe(512 * 1024);
        expect([undefined, '', ' '].map(parseMaxArchiveBytes)).toEqual(Array(3).fill(DEFAULT_MAX_ARCHIVE_BYTES));
    });
    it.each(['0', '-1', 'many', '1GB', 'Infinity'])('refuses %j rather than guess', (value) => {
        expect(() => parseMaxArchiveBytes(value)).toThrow('BACKUP_IMPORT_MAX_MB');
    });
});
