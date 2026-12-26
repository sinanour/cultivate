import { createHash, randomBytes } from 'crypto';
import { createReadStream } from 'fs';
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'fs/promises';
import path from 'path';
import { Readable, Writable } from 'stream';
import { pipeline } from 'stream/promises';
import { z } from 'zod';
import { AppError, NotFoundError } from '../../types/errors.types';
import { logger } from '../../utils/logger';
import { DEFAULT_MAX_ARCHIVE_BYTES, extractArchive, InvalidArchiveError, writeArchive } from './backup-archive';
import {
    BACKUP_FORMAT_VERSION,
    BACKUP_FREQUENCIES,
    BackupEngine,
    BackupImport,
    BackupKind,
    BackupManifest,
    BackupSettings,
    BackupTable,
    COLUMN_TYPES,
    DEFAULT_BACKUP_SETTINGS,
    StoredBackup,
    TableData,
    TableSource,
} from './backup.types';
import { describeParquetTable, readParquetTable, writeParquetTable } from './parquet-table';

const DAY = 24 * 60 * 60 * 1000;
const MANIFEST = 'manifest.json';
/** Beside the manifest of an imported backup */
const IMPORT = 'import.json';
const SETTINGS = 'settings.json';
const TEMPORARY = '.tmp-';

/** IDs become directory names, so nothing else is accepted as one. */
const ID_PATTERN = /^\d{8}T\d{6}Z-(scheduled|manual|pre-restore)-[0-9a-f]{4,}$/;

function isTimeZone(name: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: name });
        return true;
    } catch {
        return false;
    }
}

export const BackupSettingsSchema = z.object({
    enabled: z.boolean(),
    frequency: z.enum(BACKUP_FREQUENCIES),
    hour: z.number().int().min(0).max(23),
    timeZone: z.string().refine(isTimeZone, 'Unknown time zone'),
    retentionDays: z.number().int().min(1).max(3650),
});

/** What the store needs to read of a manifest. A manifest of a newer format may hold more. */
const ManifestSchema = z.looseObject({
    formatVersion: z.number().int(),
    id: z.string(),
    kind: z.enum(['SCHEDULED', 'MANUAL', 'PRE_RESTORE']),
    createdAt: z.iso.datetime(),
    createdBy: z.string().nullable(),
    engine: z.looseObject({ name: z.string(), version: z.string() }),
    migrations: z.array(z.string()),
    tables: z.array(
        z.looseObject({
            name: z.string(),
            file: z.string(),
            rows: z.number().int(),
            bytes: z.number().int(),
            sha256: z.string(),
            columns: z.array(z.looseObject({ name: z.string(), type: z.string(), nullable: z.boolean(), nativeType: z.string() })),
        })
    ),
});

/** What a manifest from elsewhere must be like. Its format is known, so nothing in it is left to find out during a restore. */
const ImportedManifestSchema = ManifestSchema.extend({
    id: z.string().regex(ID_PATTERN),
    migrations: z.array(z.string()).min(1),
    tables: z.array(
        z.looseObject({
            name: z.string().min(1),
            file: z.string(),
            rows: z.number().int().min(0),
            bytes: z.number().int().min(0),
            sha256: z.string().regex(/^[0-9a-f]{64}$/),
            columns: z.array(z.looseObject({
                name: z.string().min(1), type: z.enum(COLUMN_TYPES), nullable: z.boolean(), nativeType: z.string(),
            })).min(1),
        })
    ).min(1),
});

const ImportSchema = z.object({ importedAt: z.iso.datetime(), importedBy: z.string() });

/** The backups on the backup volume, and the policy for making them. The volume is the only record of either. */
export class BackupStore {
    /** @param maxImportBytes the largest archive that can be imported, both as uploaded and as extracted */
    constructor(readonly directory: string, readonly maxImportBytes = DEFAULT_MAX_ARCHIVE_BYTES) { }

    /** Every complete backup, newest first. */
    async list(): Promise<StoredBackup[]> {
        const backups: StoredBackup[] = [];
        for (const name of await this.entries()) {
            if (!ID_PATTERN.test(name)) continue;
            try {
                backups.push(await this.read(name));
            } catch (error) {
                logger.warn(`Ignoring backup ${name}, as its manifest cannot be read:`, error);
            }
        }
        return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    }

    async get(id: string): Promise<StoredBackup> {
        if (ID_PATTERN.test(id)) {
            try {
                return await this.read(id);
            } catch (error) {
                if (!isMissing(error)) throw error;
            }
        }
        throw new NotFoundError('Backup not found');
    }

    /**
     * Writes a backup. `produce` hands over the tables one by one and returns what else the manifest needs. The backup is
     * written under a temporary name and renamed once complete, so a listed backup is always whole.
     */
    async create(
        about: { kind: BackupKind; createdBy: string | null; now?: Date },
        produce: (add: (table: TableSource) => Promise<void>) => Promise<{ engine: BackupEngine; migrations: string[] }>
    ): Promise<BackupManifest> {
        const createdAt = (about.now ?? new Date()).toISOString();
        const time = createdAt.replace(/[-:]|\.\d+/g, '');
        const id = `${time}-${about.kind.toLowerCase().replace('_', '-')}-${randomBytes(4).toString('hex')}`;
        const temporary = path.join(this.directory, TEMPORARY + id);
        const tables: BackupTable[] = [];

        try {
            await mkdir(path.join(temporary, 'tables'), { recursive: true, mode: 0o700 });
            const { engine, migrations } = await produce(async ({ name, columns, rows }) => {
                const file = `tables/${encodeURIComponent(name)}.parquet`;
                const target = path.join(temporary, file);
                const count = await writeParquetTable(target, columns, rows);
                tables.push({ name, file, rows: count, bytes: (await stat(target)).size, sha256: await sha256(target), columns });
            });
            const manifest: BackupManifest = {
                formatVersion: BACKUP_FORMAT_VERSION, id, kind: about.kind, createdAt, createdBy: about.createdBy, engine, migrations, tables,
            };
            await writeJson(path.join(temporary, MANIFEST), manifest);
            await rename(temporary, this.path(id));
            return manifest;
        } catch (error) {
            await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
            throw error;
        }
    }

    /** Writes a backup to `destination` as a gzipped tarball, which `import` accepts. Verify the backup first. */
    async export(manifest: BackupManifest, destination: Writable): Promise<void> {
        await writeArchive(this.path(manifest.id), [MANIFEST, ...manifest.tables.map(({ file }) => file)], destination);
    }

    /**
     * Adds a backup from a gzipped tarball. It is extracted and checked under a temporary name and renamed once it is
     * known to be whole, so what is refused or interrupted leaves nothing behind.
     */
    async import(archive: Readable, by: string, now = new Date()): Promise<StoredBackup> {
        const temporary = path.join(this.directory, `${TEMPORARY}import-${randomBytes(8).toString('hex')}`);
        try {
            await mkdir(path.join(temporary, 'tables'), { recursive: true, mode: 0o700 });
            let manifest: BackupManifest | undefined;
            const files = await extractArchive(archive, temporary, this.maxImportBytes, async (id, json) => {
                // As soon as it is there: the rest of the archive may take minutes to arrive
                manifest = parseImportedManifest(id, json);
                if (await exists(this.path(id))) throw alreadyExists();
            });
            await this.verifyImport(manifest!, temporary, files);

            const imported: BackupImport = { at: now.toISOString(), by };
            await writeJson(path.join(temporary, IMPORT), { importedAt: imported.at, importedBy: imported.by });
            await rename(temporary, this.path(manifest!.id)).catch((error) => {
                // Another import of the same backup was faster
                throw ['ENOTEMPTY', 'EEXIST'].includes(error.code) ? alreadyExists() : error;
            });
            return { ...manifest!, imported };
        } catch (error) {
            await rm(temporary, { recursive: true, force: true }).catch((e) => logger.warn(`Could not delete ${temporary}; it is deleted at the next start:`, e));
            throw error;
        }
    }

    /** Fails unless the extracted files are exactly the tables that the manifest describes. */
    private async verifyImport(manifest: BackupManifest, directory: string, files: Set<string>): Promise<void> {
        const unexpected = new Set(files);
        unexpected.delete(MANIFEST);
        for (const { name, file } of manifest.tables) {
            if (!files.has(file)) throw new InvalidArchiveError(`The file of table ${name} is missing.`);
            if (!unexpected.delete(file)) throw new InvalidArchiveError(`Its manifest has the file of table ${name} twice.`);
        }
        if (unexpected.size > 0) throw new InvalidArchiveError(`It has files that its manifest does not name: ${[...unexpected].join(', ')}`);

        for (const { name, file, bytes, rows, sha256: expected, columns } of manifest.tables) {
            const target = path.join(directory, file);
            if ((await stat(target)).size !== bytes || (await sha256(target)) !== expected) {
                throw new InvalidArchiveError(`It is damaged: the file of table ${name} is not as it was written.`);
            }
            const actual = await describeParquetTable(target).catch(() => null);
            if (!actual) throw new InvalidArchiveError(`The file of table ${name} is not a Parquet file.`);
            const same = actual.columns.length === columns.length && columns.every((column) => actual.columns.includes(column.name));
            if (!same || actual.rows !== rows) {
                throw new InvalidArchiveError(`The file of table ${name} does not have the columns and rows that the manifest says.`);
            }
        }
    }

    /** Fails unless every file of the backup is present and unchanged. */
    async verify(manifest: BackupManifest): Promise<void> {
        for (const table of manifest.tables) {
            const actual = await sha256(this.file(manifest, table)).catch((error) => {
                if (isMissing(error)) return null;
                throw error;
            });
            if (actual !== table.sha256) {
                throw new Error(`The backup is damaged: the file of table ${table.name} is ${actual ? 'not as it was written' : 'missing'}`);
            }
        }
    }

    /** The backup's tables, for a database to load. Reading fails if there are not as many rows as were written. */
    tables(manifest: BackupManifest): TableData[] {
        return manifest.tables.map((table) => {
            const file = this.file(manifest, table);
            return {
                name: table.name,
                columns: table.columns,
                async *rows() {
                    let count = 0;
                    for await (const batch of readParquetTable(file, table.columns)) {
                        count += batch.length;
                        yield batch;
                    }
                    if (count !== table.rows) {
                        throw new Error(`The backup is damaged: table ${table.name} has ${count} rows instead of ${table.rows}`);
                    }
                },
            };
        });
    }

    async delete(id: string): Promise<void> {
        await this.get(id);
        // Renamed first, so that a backup is never listed with some of its files gone
        const doomed = path.join(this.directory, TEMPORARY + id);
        await rename(this.path(id), doomed);
        await rm(doomed, { recursive: true, force: true });
    }

    /**
     * Deletes the backups older than the retention period, except the newest one and the newest one taken here. An
     * imported backup is as old as its import, or an old one would be gone before it could be restored. Returns their IDs.
     */
    async prune(retentionDays: number, now = new Date()): Promise<string[]> {
        const cutoff = now.getTime() - retentionDays * DAY;
        const backups = await this.list();
        const kept = [backups[0], backups.find(({ imported }) => !imported)];
        const expired = backups.filter((backup) => !kept.includes(backup) && Date.parse(backup.imported?.at ?? backup.createdAt) < cutoff);
        for (const { id } of expired) await this.delete(id);
        return expired.map(({ id }) => id);
    }

    /** Removes what interrupted backups and deletions left behind. */
    async cleanUp(): Promise<void> {
        for (const name of await this.entries()) {
            if (name.startsWith(TEMPORARY)) await rm(path.join(this.directory, name), { recursive: true, force: true });
        }
    }

    async readSettings(): Promise<BackupSettings> {
        try {
            const stored = JSON.parse(await readFile(path.join(this.directory, SETTINGS), 'utf8'));
            // Policies had no hour or time zone at first
            const { hour, timeZone } = DEFAULT_BACKUP_SETTINGS;
            return BackupSettingsSchema.parse({ hour, timeZone, ...stored });
        } catch (error) {
            // Anything but a missing file is an error: falling back to the default could delete backups meant to be kept
            if (isMissing(error)) return { ...DEFAULT_BACKUP_SETTINGS };
            throw new Error(`The backup settings (${path.join(this.directory, SETTINGS)}) cannot be read`, { cause: error });
        }
    }

    async writeSettings(settings: BackupSettings): Promise<void> {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const temporary = path.join(this.directory, `${TEMPORARY}${SETTINGS}`);
        await rm(temporary, { force: true });
        await writeJson(temporary, settings);
        await rename(temporary, path.join(this.directory, SETTINGS));
    }

    private async read(id: string): Promise<StoredBackup> {
        const manifest = ManifestSchema.parse(JSON.parse(await readFile(path.join(this.path(id), MANIFEST), 'utf8')));
        if (manifest.id !== id) throw new Error(`The manifest is of another backup, ${manifest.id}`);
        return { ...(manifest as unknown as BackupManifest), imported: await this.readImport(id) };
    }

    private async readImport(id: string): Promise<BackupImport | undefined> {
        try {
            const { importedAt, importedBy } = ImportSchema.parse(JSON.parse(await readFile(path.join(this.path(id), IMPORT), 'utf8')));
            return { at: importedAt, by: importedBy };
        } catch (error) {
            if (isMissing(error)) return undefined;
            throw error;
        }
    }

    private path(id: string): string {
        return path.join(this.directory, id);
    }

    /** The path of a table's file, which must be inside the backup whatever the manifest says. */
    private file(manifest: BackupManifest, table: BackupTable): string {
        const root = this.path(manifest.id);
        const file = path.resolve(root, table.file);
        if (!file.startsWith(root + path.sep)) throw new Error(`The backup is damaged: ${table.file} is outside it`);
        return file;
    }

    private async entries(): Promise<string[]> {
        try {
            return await readdir(this.directory);
        } catch (error) {
            if (isMissing(error)) return [];
            throw error;
        }
    }
}

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

const exists = (file: string): Promise<boolean> => stat(file).then(() => true, () => false);

const alreadyExists = () => new AppError('BACKUP_EXISTS', 'This backup is in the list already.', 409);

/** The manifest of the backup `id` in an archive, or an error that says what is wrong with it. */
function parseImportedManifest(id: string, json: string): BackupManifest {
    let content: unknown;
    try {
        content = JSON.parse(json);
    } catch {
        throw new InvalidArchiveError('Its manifest cannot be read.');
    }
    // First, as a newer format may differ in anything else
    const formatVersion = (content as { formatVersion?: unknown } | null)?.formatVersion;
    if (typeof formatVersion === 'number' && formatVersion > BACKUP_FORMAT_VERSION) {
        throw new InvalidArchiveError('It was made by a newer version of Cultivate. Update Cultivate to import it.');
    }
    const { success, data, error } = ImportedManifestSchema.safeParse(content);
    if (!success) {
        const { path: where, message } = error.issues[0];
        throw new InvalidArchiveError(`Its manifest is wrong: ${where.join('.') || 'manifest'}: ${message}`);
    }
    if (data.id !== id) throw new InvalidArchiveError('Its manifest is of another backup.');
    if (new Set(data.tables.map(({ name }) => name)).size !== data.tables.length) throw new InvalidArchiveError('Its manifest has a table twice.');
    return data as unknown as BackupManifest;
}

async function sha256(file: string): Promise<string> {
    const hash = createHash('sha256');
    await pipeline(createReadStream(file), hash);
    return hash.digest('hex');
}

/** Writes a new file and waits until it is on the disk. */
async function writeJson(file: string, value: unknown): Promise<void> {
    const handle = await open(file, 'wx', 0o600);
    try {
        await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`);
        await handle.sync();
    } finally {
        await handle.close();
    }
}
