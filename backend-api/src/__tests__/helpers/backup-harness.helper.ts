import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { BackupStore } from '../../services/backup/backup-store';
import { BackupManifest } from '../../services/backup/backup.types';
import { Migration } from '../../services/backup/migrations';
import { PostgresDatabase } from '../../services/backup/postgres-database';
import { cloneDatabase, dropDatabase, isolatedDatabaseUrl, migrateDeploy, query } from './isolated-database.helper';

export const T = '2026-03-01T12:34:56.789Z';

/** Rows in every kind of table, with values that are easy to damage. */
export const FIXTURE = `
    INSERT INTO users (id, email, "passwordHash", role, "updatedAt", "displayName") VALUES
        ('u1', 'admin@example.com', 'hash1', 'ADMINISTRATOR', '${T}', 'Ådmin “A”'),
        ('u2', 'pii@example.com', 'hash2', 'PII_RESTRICTED', '${T}', NULL);
    INSERT INTO geographic_areas (id, name, "areaType", "parentGeographicAreaId", "updatedAt") VALUES
        ('a-child', 'Child', 'CITY', NULL, '${T}'), ('z-parent', 'Parent', 'COUNTRY', NULL, '${T}');
    -- The child sorts, and is stored, before the parent it refers to
    UPDATE geographic_areas SET "parentGeographicAreaId" = 'z-parent' WHERE id = 'a-child';
    INSERT INTO venues (id, name, address, "geographicAreaId", latitude, longitude, "venueType", "updatedAt") VALUES
        ('v1', 'Hall', E'1 Main St\\nUnit 2', 'a-child', -33.86785123, 151.20732345, 'PUBLIC_BUILDING', '${T}'),
        ('v2', 'Nowhere', '', 'a-child', NULL, NULL, NULL, '${T}');
    INSERT INTO participants (id, name, email, "dateOfBirth", "updatedAt") VALUES
        ('p1', 'Zoë 😀', 'zoe@example.com', '1899-12-31', '${T}'), ('p2', 'No email', NULL, NULL, '${T}');
    INSERT INTO participant_address_history (id, "participantId", "venueId") VALUES ('h1', 'p1', 'v1');
    INSERT INTO audit_logs (id, "userId", "actionType", "entityType", "entityId", details, timestamp) VALUES
        ('l1', 'u1', 'X', 'Y', 'Z', 'null', '${T}'),
        ('l2', NULL, 'X', 'Y', 'Z', '{"big": 12345678901234567890, "nested": [1.10, {"a": null}]}', '${T}');
`;

/** A database with the fixture and a backup volume for each test, removed afterwards. */
export class BackupHarness {
    url = '';
    directory = '';
    store = new BackupStore('');
    private template = '';
    private urls: string[] = [];

    /** Registers the set-up and tear-down with Jest. */
    install(): this {
        beforeAll(async () => {
            this.template = isolatedDatabaseUrl();
            migrateDeploy(this.template);
        });
        afterAll(() => dropDatabase(this.template));
        beforeEach(async () => {
            this.directory = await mkdtemp(path.join(tmpdir(), 'cultivate-backup-'));
            this.store = new BackupStore(this.directory);
            this.url = await this.createDatabase();
        });
        afterEach(async () => {
            await rm(this.directory, { recursive: true, force: true });
            await Promise.all(this.urls.splice(0).map(dropDatabase));
        });
        return this;
    }

    /** @param prisma a prisma directory with other migrations than the application's */
    async createDatabase({ prisma, fixture = FIXTURE }: { prisma?: string; fixture?: string } = {}): Promise<string> {
        const url = prisma ? isolatedDatabaseUrl() : await cloneDatabase(this.template);
        this.urls.push(url);
        if (prisma) migrateDeploy(url, prisma);
        await query(url, fixture);
        return url;
    }

    backUp(from = this.url): Promise<BackupManifest> {
        return this.store.create({ kind: 'MANUAL', createdBy: null }, (add) => new PostgresDatabase(from).snapshot(add));
    }

    async restore(manifest: BackupManifest, to = this.url, migrations?: () => Promise<Migration[]>): Promise<void> {
        await this.store.verify(manifest);
        await new PostgresDatabase(to, migrations).restore({ migrations: manifest.migrations, tables: this.store.tables(manifest) });
    }
}

/** Every row of every table as text, except what a restore changes on purpose. */
export async function contents(of: string): Promise<Record<string, string[]>> {
    const tables = await query<{ name: string }>(of, `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
    const result: Record<string, string[]> = {};
    for (const { name } of tables.filter((t) => t.name !== '_prisma_migrations')) {
        const row = name === 'users' ? `(to_jsonb(t) - 'lastInvalidationTimestamp')::text` : 't::text';
        result[name] = (await query<{ row: string }>(of, `SELECT ${row} AS row FROM "${name}" t ORDER BY 1`)).map((r) => r.row);
    }
    return result;
}
