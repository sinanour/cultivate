import { createHash, randomBytes } from 'crypto';
import { createReadStream } from 'fs';
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'fs/promises';
import path from 'path';
import { pipeline } from 'stream/promises';
import { z } from 'zod';
import { NotFoundError } from '../../types/errors.types';
import { logger } from '../../utils/logger';
import {
    BACKUP_FORMAT_VERSION,
    BACKUP_FREQUENCIES,
    BackupEngine,
    BackupKind,
    BackupManifest,
    BackupSettings,
    BackupTable,
    DEFAULT_BACKUP_SETTINGS,
    TableData,
    TableSource,
} from './backup.types';
import { readParquetTable, writeParquetTable } from './parquet-table';

const DAY = 24 * 60 * 60 * 1000;
const MANIFEST = 'manifest.json';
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

/** The backups on the backup volume, and the policy for making them. The volume is the only record of either. */
export class BackupStore {
    constructor(readonly directory: string) { }

    /** Every complete backup, newest first. */
    async list(): Promise<BackupManifest[]> {
        const backups: BackupManifest[] = [];
        for (const name of await this.entries()) {
            if (!ID_PATTERN.test(name)) continue;
            try {
                backups.push(await this.readManifest(name));
            } catch (error) {
                logger.warn(`Ignoring backup ${name}, as its manifest cannot be read:`, error);
            }
        }
        return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    }

    async get(id: string): Promise<BackupManifest> {
        if (ID_PATTERN.test(id)) {
            try {
                return await this.readManifest(id);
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
            await rename(temporary, path.join(this.directory, id));
            return manifest;
        } catch (error) {
            await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
            throw error;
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
        await rename(path.join(this.directory, id), doomed);
        await rm(doomed, { recursive: true, force: true });
    }

    /** Deletes the backups older than the retention period, except the newest one. Returns their IDs. */
    async prune(retentionDays: number, now = new Date()): Promise<string[]> {
        const cutoff = now.getTime() - retentionDays * DAY;
        const expired = (await this.list()).slice(1).filter((backup) => Date.parse(backup.createdAt) < cutoff);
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

    private async readManifest(id: string): Promise<BackupManifest> {
        const manifest = ManifestSchema.parse(JSON.parse(await readFile(path.join(this.directory, id, MANIFEST), 'utf8')));
        if (manifest.id !== id) throw new Error(`The manifest is of another backup, ${manifest.id}`);
        return manifest as unknown as BackupManifest;
    }

    /** The path of a table's file, which must be inside the backup whatever the manifest says. */
    private file(manifest: BackupManifest, table: BackupTable): string {
        const root = path.join(this.directory, manifest.id);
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
