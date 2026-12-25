import { createHash } from 'crypto';
import { readdir, readFile } from 'fs/promises';
import path from 'path';
import { BACKUP_FORMAT_VERSION, BackupManifest } from './backup.types';

export interface Migration {
    name: string;
    sql: string;
    /** As Prisma records it: the SHA-256 of the file */
    checksum: string;
}

/** The migrations the application ships with. The same path from src/ and from dist/. */
export const MIGRATIONS_DIR = path.resolve(__dirname, '../../../prisma/migrations');

/** Reads the application's migrations, in the order Prisma applies them. */
export async function readMigrations(directory = MIGRATIONS_DIR): Promise<Migration[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const names = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
    return Promise.all(
        names.map(async (name) => {
            const content = await readFile(path.join(directory, name, 'migration.sql'));
            return { name, sql: content.toString('utf8'), checksum: createHash('sha256').update(content).digest('hex') };
        })
    );
}

export type Compatibility =
    | { status: 'CURRENT' }
    /** The backup has an older schema: restoring it applies this many migrations to its data */
    | { status: 'UPGRADE'; pendingMigrations: number }
    | { status: 'INCOMPATIBLE'; reason: string };

/** Whether a backup can be restored by this version of the application. */
export function checkCompatibility(
    manifest: Pick<BackupManifest, 'formatVersion' | 'engine' | 'migrations'>,
    available: string[],
    engine: string
): Compatibility {
    if (manifest.formatVersion > BACKUP_FORMAT_VERSION) {
        return { status: 'INCOMPATIBLE', reason: 'It was made by a newer version of Cultivate. Update Cultivate to restore it.' };
    }
    if (manifest.engine.name !== engine) {
        return { status: 'INCOMPATIBLE', reason: `It was made from a ${manifest.engine.name} database, and this one is ${engine}.` };
    }
    const unknown = manifest.migrations.filter((name) => !available.includes(name));
    if (unknown.length > 0) {
        return {
            status: 'INCOMPATIBLE',
            reason: `It was made by a different version of Cultivate, with database changes this version does not have (${unknown.join(', ')}).`,
        };
    }
    const pendingMigrations = available.length - manifest.migrations.length;
    return pendingMigrations === 0 ? { status: 'CURRENT' } : { status: 'UPGRADE', pendingMigrations };
}
