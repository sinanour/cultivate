import { readFile } from 'fs/promises';
import path from 'path';
import { Migration, readMigrations } from '../../../services/backup/migrations';
import { PostgresDatabase } from '../../../services/backup/postgres-database';
import { BackupHarness, contents } from '../../helpers/backup-harness.helper';
import { databaseName, migrateDeploy, query, stagingDatabases } from '../../helpers/isolated-database.helper';

jest.setTimeout(60_000);

describe('PostgresDatabase', () => {
    const h = new BackupHarness().install();

    it('backs up every table, with the migration history and engine-neutral types', async () => {
        const manifest = await h.backUp(h.url);
        const names = (await query<{ name: string }>(h.url, `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`)).map((t) => t.name);
        expect(manifest.tables.map((t) => t.name).sort()).toEqual(names.sort());
        expect(manifest.tables.map((t) => t.name)).toContain('_prisma_migrations');
        expect(manifest.migrations).toEqual((await readMigrations()).map((m) => m.name));
        expect(manifest.engine).toEqual({ name: 'postgresql', version: expect.stringMatching(/^\d+/) });

        const types = (table: string) => Object.fromEntries(manifest.tables.find((t) => t.name === table)!.columns.map((c) => [c.name, c.type]));
        expect(types('venues')).toMatchObject({ latitude: 'decimal', venueType: 'string', version: 'int32', createdAt: 'timestamp' });
        expect(types('audit_logs')).toMatchObject({ details: 'json' });
        expect(types('oauth_clients')).toMatchObject({ redirectUris: 'list' });
        expect(types('_prisma_migrations')).toMatchObject({ started_at: 'timestamptz' });
    });

    it('restores exactly what was backed up, whatever happened since', async () => {
        await query(h.url, `INSERT INTO oauth_clients (id, name, "redirectUris") VALUES ('c1', 'App', ARRAY['https://a.example/x,y', 'http://b/"q"']), ('c2', 'None', '{}')`);
        const before = await contents(h.url);
        const manifest = await h.backUp(h.url);

        await query(h.url, `
            DELETE FROM participant_address_history; DELETE FROM participants WHERE id = 'p1'; DELETE FROM oauth_clients;
            UPDATE venues SET name = 'Changed';
            INSERT INTO roles (id, name, "updatedAt") VALUES ('new', 'New', now())`);
        expect(await contents(h.url)).not.toEqual(before);

        await h.restore(manifest, h.url);
        expect(await contents(h.url)).toEqual(before);
        expect(await stagingDatabases(h.url)).toEqual([]);
    });

    it('restores into a new, empty installation', async () => {
        const manifest = await h.backUp(h.url);
        const fresh = await h.createDatabase({ fixture: 'SELECT 1' });
        await h.restore(manifest, fresh);
        expect(await contents(fresh)).toEqual(await contents(h.url));
    });

    it('leaves constraints, indexes and the migration history as Prisma expects them', async () => {
        const definitions = () => query(h.url, `
            SELECT conname AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace = 'public'::regnamespace
            UNION ALL SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`);
        const before = await definitions();
        await h.restore(await h.backUp(h.url), h.url);
        expect(await definitions()).toEqual(before);
        expect(migrateDeploy(h.url)).toContain('No pending migrations to apply');
        await expect(query(h.url, `INSERT INTO venues (id, name, address, "geographicAreaId", "updatedAt") VALUES ('x', 'x', 'x', 'missing', now())`))
            .rejects.toThrow(/foreign key/);
    });

    it('ends every session, and forgets pending app authorizations', async () => {
        await query(h.url, `
            INSERT INTO oauth_clients (id, name) VALUES ('c1', 'App');
            INSERT INTO oauth_authorization_requests (id, "clientId", "redirectUri", "codeChallenge", "requestedScope", resource, "expiresAt")
            VALUES ('r1', 'c1', 'x', 'x', 'x', 'x', now() + interval '1 hour')`);
        const manifest = await h.backUp(h.url);
        const start = Date.now();
        await h.restore(manifest, h.url);
        const users = await query<{ at: string }>(h.url, `SELECT (extract(epoch FROM "lastInvalidationTimestamp") * 1000)::float8 AS at FROM users`);
        expect(users).toHaveLength(2);
        for (const { at } of users) expect(Number(at)).toBeGreaterThanOrEqual(start - 1000);
        expect(await query(h.url, 'SELECT id FROM oauth_authorization_requests')).toEqual([]);
    });

    it('keeps types Cultivate does not use yet', async () => {
        const migration: Migration = {
            name: '20990101000000_types', checksum: '0'.repeat(64),
            sql: `CREATE TYPE mood AS ENUM ('ok', 'it''s "fine"');
                  CREATE TABLE "samples" ("id" BIGSERIAL PRIMARY KEY, small SMALLINT, big BIGINT, yes BOOLEAN, f4 REAL, f8 DOUBLE PRECISION, n NUMERIC, ts TIMESTAMP(6),
                    tz TIMESTAMPTZ(6), d DATE, t TIME, u UUID, bin BYTEA, moods mood[], ints INT[], times TIMESTAMP[], i INTERVAL, net INET, "Odd ""name""" TEXT,
                    twice BIGINT GENERATED ALWAYS AS (big * 2) STORED)`,
        };
        await query(h.url, migration.sql);
        await query(h.url, `INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at) VALUES ('m', $1, $2, now())`, [migration.checksum, migration.name]);
        await query(h.url, `INSERT INTO samples (small, big, yes, f4, f8, n, ts, tz, d, t, u, bin, moods, ints, times, i, net, "Odd ""name""") VALUES
            (-5, 4000000000000000000, true, 0.1, 1e-300, 123456789012345678901234567890.123456789, '2026-01-02 03:04:05.678901', '2026-01-02 03:04:05.678901+05:30', '0044-03-15 BC', '23:59:59.999999',
             'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', '\\x00ff10', ARRAY['ok', NULL, 'it''s "fine"']::mood[], ARRAY[1, NULL, -3], ARRAY['1999-12-31 23:59:59.123456']::timestamp[], '1 year 2 days 03:00', '10.0.0.0/8', 'x'),
            (NULL, NULL, false, 'NaN', '-Infinity', 'NaN', '0001-01-01 BC', '12026-01-01 00:00:00Z', '20225-06-01', NULL, NULL, '', '{}', '{}', NULL, NULL, NULL, NULL),
            (NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)`);
        const before = await contents(h.url);
        const manifest = await h.backUp(h.url);
        await query(h.url, 'DELETE FROM samples');
        await h.restore(manifest, h.url, async () => [...(await readMigrations()), migration]);
        expect(await contents(h.url)).toEqual(before);
    });

    it('takes one consistent snapshot while others write', async () => {
        const seen: Record<string, number> = {};
        await new PostgresDatabase(h.url).snapshot(async ({ name, rows }) => {
            if (Object.keys(seen).length === 0) {
                await query(h.url, `INSERT INTO venues (id, name, address, "geographicAreaId", "updatedAt") VALUES ('late', 'Late', '', 'a-child', now())`);
            }
            seen[name] = 0;
            for await (const batch of rows) seen[name] += batch.length;
        });
        expect(seen.venues).toBe(2);
    });

    it('reads large tables in batches', async () => {
        await query(h.url, `INSERT INTO roles (id, name, "updatedAt") SELECT i::text, 'Role ' || i, now() FROM generate_series(1, 25000) i`);
        const sizes: number[] = [];
        await new PostgresDatabase(h.url).snapshot(async ({ name, rows }) => {
            for await (const batch of rows) if (name === 'roles') sizes.push(batch.length);
        });
        expect(sizes).toEqual([10000, 10000, 5000]);
        const manifest = await h.backUp(h.url);
        await query(h.url, 'DELETE FROM roles');
        await h.restore(manifest, h.url);
        expect(await query(h.url, 'SELECT count(*)::int AS n FROM roles')).toEqual([{ n: 25000 }]);
    });

    it('removes staging databases that an interrupted restore left behind, and only those', async () => {
        const name = databaseName(h.url);
        await query(h.url, `CREATE DATABASE "${name}_restore_0123abcd"`);
        await query(h.url, `CREATE DATABASE "${name}_restore_mine"`);
        await new PostgresDatabase(h.url).cleanUp();
        expect(await stagingDatabases(h.url)).toEqual([`${name}_restore_mine`]);
        await query(h.url, `DROP DATABASE "${name}_restore_mine"`);
    });

    it('writes checksums of the files as they are', async () => {
        const manifest = await h.backUp(h.url);
        const users = manifest.tables.find((t) => t.name === 'users')!;
        const bytes = await readFile(path.join(h.directory, manifest.id, users.file));
        expect(bytes.length).toBe(users.bytes);
        expect(users.rows).toBe(2);
    });
});
