import { rm } from 'fs/promises';
import { BackupManifest } from '../../../services/backup/backup.types';
import { Migration, readMigrations } from '../../../services/backup/migrations';
import { BackupHarness, contents, FIXTURE, T } from '../../helpers/backup-harness.helper';
import { prismaDirectoryUpTo, query, stagingDatabases } from '../../helpers/isolated-database.helper';

jest.setTimeout(60_000);

describe('PostgresDatabase: schema changes and failures', () => {
    const h = new BackupHarness().install();

    it('upgrades a backup of an older schema, running data migrations on its rows', async () => {
        const oldPrisma = await prismaDirectoryUpTo('20261216000000_user_theme');
        try {
            const old = await h.createDatabase({ prisma: oldPrisma, fixture: `${FIXTURE}
                INSERT INTO saved_reports (id, name, "reportType", "ownerId", filter, "updatedAt") VALUES
                    ('r1', 'Growth', 'GROWTH', 'u1', '{"grouping": "x"}', '${T}'), ('r2', 'Engagement', 'ENGAGEMENT', 'u1', '{}', '${T}');` });
            const manifest = await h.backUp(old);
            expect(manifest.migrations[manifest.migrations.length - 1]).toBe('20261216000000_user_theme');
            expect(manifest.tables.map((t) => t.name)).not.toContain('oauth_clients');

            await query(h.url, `INSERT INTO oauth_clients (id, name) VALUES ('later', 'Connected after the backup')`);
            await h.restore(manifest, h.url);

            // 20261217000000_saved_report_all_time gives growth reports without a date range one of all time
            expect(await query(h.url, 'SELECT id, filter FROM saved_reports ORDER BY id')).toEqual([
                { id: 'r1', filter: { grouping: 'x', dateRange: { type: 'allTime' } } }, { id: 'r2', filter: {} },
            ]);
            expect(await query(h.url, 'SELECT id FROM participants ORDER BY id')).toEqual([{ id: 'p1' }, { id: 'p2' }]);
            // A table that did not exist yet ends up empty, as it would have been
            expect(await query(h.url, 'SELECT id FROM oauth_clients')).toEqual([]);
        } finally {
            await rm(oldPrisma, { recursive: true, force: true });
        }
    });

    it('upgrades a backup of the very first schema', async () => {
        const oldPrisma = await prismaDirectoryUpTo('20260128020732_init');
        try {
            const old = await h.createDatabase({ prisma: oldPrisma, fixture: `
                INSERT INTO users (id, email, "passwordHash", role, "updatedAt") VALUES ('u1', 'a@example.com', 'x', 'EDITOR', '${T}')` });
            await h.restore(await h.backUp(old), h.url);
            expect(await query(h.url, 'SELECT id, role, theme FROM users')).toEqual([{ id: 'u1', role: 'EDITOR', theme: 'SYSTEM' }]);
        } finally {
            await rm(oldPrisma, { recursive: true, force: true });
        }
    });

    it('carries today\'s backups through migrations that rename, retype, backfill and extend enums', async () => {
        const manifest = await h.backUp(h.url);
        const sql = [
            `ALTER TYPE "UserRole" ADD VALUE 'AUDITOR'`,
            `ALTER TABLE "venues" RENAME COLUMN "address" TO "streetAddress";
             ALTER TABLE "users" ADD COLUMN "initial" TEXT;
             UPDATE "users" SET "initial" = left("email", 1), "role" = CASE WHEN id = 'u2' THEN 'AUDITOR'::"UserRole" ELSE "role" END;
             ALTER TABLE "users" ALTER COLUMN "initial" SET NOT NULL;
             CREATE TABLE "tickets" ("id" SERIAL PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "users"("id"));
             INSERT INTO "tickets" ("userId") SELECT id FROM "users";`,
        ];
        const future: Migration[] = sql.map((text, i) => ({ name: `2099010${i + 1}000000_future`, sql: text, checksum: String(i).repeat(64) }));
        const migrations = async () => [...(await readMigrations()), ...future];
        for (const migration of future) {
            await query(h.url, migration.sql);
            await query(h.url, `INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at) VALUES ($1, $2, $3, now())`,
                [migration.name.slice(0, 30), migration.checksum, migration.name]);
        }
        await query(h.url, `UPDATE venues SET "streetAddress" = 'changed'; DELETE FROM tickets`);

        await h.restore(manifest, h.url, migrations);
        expect(await query(h.url, `SELECT id, "streetAddress" FROM venues ORDER BY id`)).toEqual([{ id: 'v1', streetAddress: '1 Main St\nUnit 2' }, { id: 'v2', streetAddress: '' }]);
        expect(await query(h.url, 'SELECT id, initial, role FROM users ORDER BY id')).toEqual([
            { id: 'u1', initial: 'a', role: 'ADMINISTRATOR' }, { id: 'u2', initial: 'p', role: 'AUDITOR' },
        ]);
        expect(await query(h.url, 'SELECT id FROM tickets ORDER BY id')).toEqual([{ id: 1 }, { id: 2 }]);
        // The sequence continues after the restored rows
        expect(await query(h.url, `INSERT INTO tickets ("userId") VALUES ('u1') RETURNING id`)).toEqual([{ id: 3 }]);

        // The upgraded database can be backed up and restored in turn
        const before = await contents(h.url);
        const next = await h.backUp(h.url);
        await query(h.url, 'DELETE FROM tickets');
        await h.restore(next, h.url, migrations);
        expect(await contents(h.url)).toEqual(before);
    });

    describe('when a restore fails', () => {
        async function expectNothingChanged(manifest: BackupManifest, message: RegExp, migrations?: () => Promise<Migration[]>) {
            await query(h.url, `UPDATE venues SET name = 'Live'`);
            const before = await contents(h.url);
            await expect(h.restore(manifest, h.url, migrations)).rejects.toThrow(message);
            expect(await contents(h.url)).toEqual(before);
            expect(await query(h.url, 'SELECT id FROM users WHERE "lastInvalidationTimestamp" IS NOT NULL')).toEqual([]);
            expect(await stagingDatabases(h.url)).toEqual([]);
        }

        it('refuses a backup with a column its migrations do not create', async () => {
            await query(h.url, 'ALTER TABLE venues ADD COLUMN "handMade" TEXT');
            const manifest = await h.backUp(h.url);
            await expectNothingChanged(manifest, /venues has no column handMade/);
        });

        it('refuses a backup without one of the tables', async () => {
            const manifest = await h.backUp(h.url);
            await expectNothingChanged({ ...manifest, tables: manifest.tables.filter((t) => t.name !== 'roles') }, /incomplete: it lacks roles/);
        });

        it('stops at a migration that fails on the backup\'s data', async () => {
            const manifest = await h.backUp(h.url);
            const bad: Migration = { name: '20990101000000_bad', sql: 'ALTER TABLE participants ALTER COLUMN email SET NOT NULL', checksum: '0'.repeat(64) };
            await query(h.url, `INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at) VALUES ('bad', $1, $2, now())`, [bad.checksum, bad.name]);
            await expectNothingChanged(manifest, /Migration 20990101000000_bad failed: .*null values/, async () => [...(await readMigrations()), bad]);
        });

        it('rolls back the live database when replacing its rows fails half-way', async () => {
            const manifest = await h.backUp(h.url);
            // Only the live database has this rule, so staging succeeds
            await query(h.url, `ALTER TABLE venues ADD CONSTRAINT live_only CHECK (name <> 'Nowhere') NOT VALID`);
            await expectNothingChanged(manifest, /live_only/);
        });

        it('refuses to restore over a database that lacks migrations', async () => {
            const manifest = await h.backUp(h.url);
            await query(h.url, `DELETE FROM _prisma_migrations WHERE migration_name = '20261223000000_oauth_mcp'`);
            await expectNothingChanged(manifest, /not up to date: it lacks 20261223000000_oauth_mcp/);
        });
    });
});
