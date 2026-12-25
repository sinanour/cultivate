import { randomBytes, randomUUID } from 'crypto';
import { Client, ClientConfig, escapeIdentifier, escapeLiteral } from 'pg';
import { parse, toClientConfig } from 'pg-connection-string';
import { logger } from '../../utils/logger';
import { BackupColumn, BackupDatabase, BackupEngine, Cell, RowBatches, TableData, TableSource } from './backup.types';
import { CODECS, columnType } from './column-codecs';
import { Migration, readMigrations } from './migrations';

/** Rows read from the database at a time, which is also a Parquet row group. */
const READ_BATCH = 10_000;
/** Rows per INSERT. */
const WRITE_BATCH = 1_000;

const MIGRATIONS_TABLE = '_prisma_migrations';

/** The lock `prisma migrate` holds while it runs. */
const PRISMA_MIGRATE_LOCK = 72707369;

/** As Prisma creates it. */
const CREATE_MIGRATIONS_TABLE = `
    CREATE TABLE "${MIGRATIONS_TABLE}" (
        "id" VARCHAR(36) PRIMARY KEY NOT NULL,
        "checksum" VARCHAR(64) NOT NULL,
        "finished_at" TIMESTAMPTZ,
        "migration_name" VARCHAR(255) NOT NULL,
        "logs" TEXT,
        "rolled_back_at" TIMESTAMPTZ,
        "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "applied_steps_count" INTEGER NOT NULL DEFAULT 0
    )`;

/**
 * Ends every session and app connection. The backup may hold access that was withdrawn after it was taken: earlier
 * tokens and OAuth grants are refused once they are older than this timestamp (AuthMiddleware, OAuthService).
 */
const END_SESSIONS = `
    UPDATE "users" SET "lastInvalidationTimestamp" = timezone('utc', now());
    DELETE FROM "oauth_authorization_requests";`;

type Table = Pick<TableSource, 'name' | 'columns'>;

/**
 * Backs up and restores the application's PostgreSQL database. It has connections of its own, as it needs cursors, long
 * transactions and scripts of several statements, which Prisma does not offer.
 */
export class PostgresDatabase implements BackupDatabase {
    readonly engine = 'postgresql';
    private readonly config: ClientConfig;
    private readonly schema: string;

    /**
     * @param url the application's DATABASE_URL
     * @param loadMigrations the application's migrations
     */
    constructor(url: string, private loadMigrations: () => Promise<Migration[]> = readMigrations) {
        // Prisma, like libpq, does not verify the server's certificate for sslmode=require
        this.config = toClientConfig(parse(url, { useLibpqCompat: true }));
        this.schema = /[?&]schema=([^&]+)/.exec(url)?.[1] ?? 'public';
    }

    async snapshot(consume: (table: TableSource) => Promise<void>): Promise<{ engine: BackupEngine; migrations: string[] }> {
        return this.withClient(this.config, async (client) => {
            await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
            const { rows: [{ version }] } = await client.query(`SELECT current_setting('server_version') AS version`);
            const migrations = await appliedMigrations(client);
            for (const table of await this.tables(client)) {
                await consume({ ...table, rows: readRows(client, table) });
            }
            await client.query('COMMIT');
            return { engine: { name: this.engine, version }, migrations };
        });
    }

    /** See "Restore by replaying migrations" in .kiro/specs/backup-and-restore/design.md. */
    async restore(backup: { migrations: string[]; tables: TableData[] }): Promise<void> {
        const migrations = await this.loadMigrations();
        await this.withClient(this.config, async (live) => {
            const applied = await appliedMigrations(live);
            const missing = migrations.filter(({ name }) => !applied.includes(name));
            if (missing.length > 0) {
                throw new Error(`The database is not up to date: it lacks ${missing.map((m) => m.name).join(', ')}`);
            }

            const database = await this.createStagingDatabase(live);
            try {
                await this.withClient({ ...this.config, database }, async (staging) => {
                    await this.rebuild(staging, backup, migrations);
                    await this.replace(live, staging);
                });
            } finally {
                // A replacement that failed leaves its transaction open, in which nothing else can run
                await live.query('ROLLBACK').catch(() => undefined);
                await live
                    .query(`DROP DATABASE IF EXISTS ${escapeIdentifier(database)} WITH (FORCE)`)
                    .catch((error) => logger.warn(`Could not drop ${database}; it is dropped at the next start:`, error));
            }
        });
    }

    async cleanUp(): Promise<void> {
        await this.withClient(this.config, async (client) => {
            const { rows } = await client.query<{ name: string }>(
                `SELECT datname AS name FROM pg_database WHERE left(datname, length($1)) = $1 AND right(datname, 8) ~ '^[0-9a-f]{8}$'
                 AND length(datname) = length($1) + 8`,
                [stagingPrefix(client.database!)]
            );
            for (const { name } of rows) {
                // Without FORCE, so that one another process is using stays
                await client
                    .query(`DROP DATABASE IF EXISTS ${escapeIdentifier(name)}`)
                    .catch((error) => logger.warn(`Could not drop ${name}:`, error));
            }
        });
    }

    // ---------------------------------------------------------------- Restore

    /** Makes the staging database what the live one would be had it been restored before the later migrations ran. */
    private async rebuild(staging: Client, backup: { migrations: string[]; tables: TableData[] }, migrations: Migration[]) {
        const run = async ({ name, sql }: Migration) => {
            try {
                await staging.query(sql);
            } catch (error) {
                throw new Error(`Migration ${name} failed: ${(error as Error).message}`, { cause: error });
            }
        };

        if (this.schema !== 'public') await staging.query(`CREATE SCHEMA ${escapeIdentifier(this.schema)}`);
        await staging.query(CREATE_MIGRATIONS_TABLE);
        for (const name of backup.migrations) {
            const migration = migrations.find((m) => m.name === name);
            if (!migration) throw new Error(`The backup needs migration ${name}, which this version does not have`);
            await run(migration);
        }

        const expected = await this.tables(staging);
        const absent = expected.filter(({ name }) => !backup.tables.some((table) => table.name === name));
        if (absent.length > 0) throw new Error(`The backup is incomplete: it lacks ${absent.map((t) => t.name).join(', ')}`);
        // Tables no migration creates are not the application's. The live ones are left as they are.
        const foreign = backup.tables.filter(({ name }) => !expected.some((table) => table.name === name));
        if (foreign.length > 0) logger.warn(`Not restoring tables unknown to Cultivate: ${foreign.map((t) => t.name).join(', ')}`);

        await staging.query('BEGIN');
        await this.load(staging, backup.tables.filter((table) => !foreign.includes(table)));
        await staging.query('COMMIT');

        for (const migration of migrations.filter(({ name }) => !backup.migrations.includes(name))) {
            const startedAt = new Date();
            await run(migration);
            await staging.query(
                `INSERT INTO "${MIGRATIONS_TABLE}" (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
                 VALUES ($1, $2, $3, $4, clock_timestamp(), 1)`,
                [randomUUID(), migration.checksum, migration.name, startedAt]
            );
        }
    }

    /**
     * Replaces the live rows with those in staging, in one transaction. The live migration history stays: it describes
     * the live schema, which does not change.
     */
    private async replace(live: Client, staging: Client): Promise<void> {
        const tables = (await this.tables(staging)).filter(({ name }) => name !== MIGRATIONS_TABLE);
        await live.query('BEGIN');
        await live.query(`SELECT pg_advisory_xact_lock(${PRISMA_MIGRATE_LOCK})`);
        await staging.query('BEGIN READ ONLY');
        await this.load(live, tables.map((table) => ({ ...table, rows: () => readRows(staging, table) })));
        await staging.query('COMMIT');
        await live.query(END_SESSIONS);
        await live.query('COMMIT');
    }

    /** Replaces the rows of the given tables. Must run in a transaction. */
    private async load(client: Client, tables: TableData[]): Promise<void> {
        const targets = await this.tables(client);
        // Dropped and added back, as rows may arrive before those they refer to; adding them back checks every row
        const { rows: foreignKeys } = await client.query<{ table: string; name: string; definition: string }>(
            `SELECT c.relname AS table, k.conname AS name, pg_get_constraintdef(k.oid) AS definition
             FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
             WHERE k.contype = 'f' AND k.conparentid = 0 AND c.relnamespace = $1::regnamespace`,
            [escapeIdentifier(this.schema)]
        );
        for (const { table, name } of foreignKeys) {
            await client.query(`ALTER TABLE ${escapeIdentifier(table)} DROP CONSTRAINT ${escapeIdentifier(name)}`);
        }
        await client.query(`TRUNCATE ${tables.map(({ name }) => escapeIdentifier(name)).join(', ')}`);

        for (const table of tables) {
            const target = targets.find(({ name }) => name === table.name);
            if (!target) throw new Error(`The database has no table ${table.name}`);
            await insertRows(client, table, target);
            await advanceSequences(client, target);
        }
        for (const { table, name, definition } of foreignKeys) {
            await client.query(`ALTER TABLE ${escapeIdentifier(table)} ADD CONSTRAINT ${escapeIdentifier(name)} ${definition}`);
        }
    }

    private async createStagingDatabase(live: Client): Promise<string> {
        const name = stagingPrefix(live.database!) + randomBytes(4).toString('hex');
        const { rows: [locale] } = await live.query<{ encoding: string; collate: string; ctype: string }>(
            `SELECT pg_encoding_to_char(encoding) AS encoding, datcollate AS collate, datctype AS ctype
             FROM pg_database WHERE datname = current_database()`
        );
        try {
            await live.query(
                `CREATE DATABASE ${escapeIdentifier(name)} TEMPLATE template0 ENCODING ${escapeLiteral(locale.encoding)}
                 LC_COLLATE ${escapeLiteral(locale.collate)} LC_CTYPE ${escapeLiteral(locale.ctype)}`
            );
        } catch (error) {
            if ((error as { code?: string }).code !== '42501') throw error;
            throw new Error('Restoring needs a temporary database, which the database user may not create (CREATEDB)', { cause: error });
        }
        return name;
    }

    // ---------------------------------------------------------------- Shared

    /** The schema's tables with their columns, except generated columns and what extensions own. */
    private async tables(client: Client): Promise<Table[]> {
        const { rows } = await client.query<{ table: string; column: string; type: string; is_array: boolean; native: string; nullable: boolean }>(
            `SELECT c.relname AS table, a.attname AS column, t.typname AS type, t.typcategory = 'A' AS is_array,
                    format_type(a.atttypid, a.atttypmod) AS native, NOT a.attnotnull AS nullable
             FROM pg_class c
             JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
             JOIN pg_type t ON t.oid = a.atttypid
             WHERE c.relnamespace = $1::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition
               AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
             ORDER BY c.relname, a.attnum`,
            [escapeIdentifier(this.schema)]
        );
        const tables = new Map<string, BackupColumn[]>();
        for (const row of rows) {
            if (!tables.has(row.table)) tables.set(row.table, []);
            tables.get(row.table)!.push({
                name: row.column, type: columnType(row.type, row.is_array), nullable: row.nullable, nativeType: row.native,
            });
        }
        return [...tables].map(([name, columns]) => ({ name, columns }));
    }

    /** Runs `work` with a connection that sees only the application's schema. Closing it rolls back what is not committed. */
    private async withClient<T>(config: ClientConfig, work: (client: Client) => Promise<T>): Promise<T> {
        const client = new Client(config);
        // A connection lost between queries would otherwise crash the process; the next query fails instead
        client.on('error', (error) => logger.error('Lost the database connection of a backup or restore:', error));
        await client.connect();
        try {
            await client.query(`SET search_path TO ${escapeIdentifier(this.schema)}`);
            await client.query(`SET lock_timeout TO '30s'`);
            return await work(client);
        } finally {
            await client.end().catch(() => undefined);
        }
    }
}

const stagingPrefix = (database: string) => `${database.slice(0, 40)}_restore_`;

async function appliedMigrations(client: Client): Promise<string[]> {
    const { rows } = await client.query<{ name: string }>(
        `SELECT migration_name AS name FROM "${MIGRATIONS_TABLE}"
         WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY started_at, migration_name`
    );
    return rows.map(({ name }) => name);
}

/** Reads a table through a cursor. Must run in a transaction. */
async function* readRows(client: Client, { name, columns }: Table): RowBatches & AsyncGenerator<Cell[][]> {
    const codecs = columns.map(({ type }) => CODECS[type]);
    const values = columns.map((column, i) => codecs[i].read(escapeIdentifier(column.name)));
    await client.query(`DECLARE backup_rows NO SCROLL CURSOR FOR SELECT ${values.join(', ')} FROM ${escapeIdentifier(name)}`);
    for (; ;) {
        const { rows } = await client.query<Array<string | null>>({ text: `FETCH ${READ_BATCH} FROM backup_rows`, rowMode: 'array' });
        if (rows.length === 0) break;
        yield rows.map((row) => row.map((text, i) => (text === null ? null : codecs[i].parse(text))));
    }
    await client.query('CLOSE backup_rows');
}

async function insertRows(client: Client, source: TableData, target: Table): Promise<void> {
    const columns = source.columns.map((column) => {
        const found = target.columns.find(({ name }) => name === column.name);
        if (!found) throw new Error(`Table ${source.name} has no column ${column.name}, which the backup has`);
        return found;
    });
    // Rows travel as JSON objects of texts, which the statement turns into the columns' types
    const insert =
        `INSERT INTO ${escapeIdentifier(source.name)} (${columns.map(({ name }) => escapeIdentifier(name)).join(', ')})
         OVERRIDING SYSTEM VALUE
         SELECT ${columns.map(({ type, nativeType }, i) => CODECS[type].write(`r.c${i}`, nativeType)).join(', ')}
         FROM json_to_recordset($1::json) AS r(${columns.map((_, i) => `c${i} text`).join(', ')})`;
    const formats = source.columns.map(({ type }) => CODECS[type].format);

    for await (const batch of source.rows()) {
        for (let start = 0; start < batch.length; start += WRITE_BATCH) {
            const rows = batch.slice(start, start + WRITE_BATCH).map((row) =>
                Object.fromEntries(row.flatMap((cell, i) => (cell === null ? [] : [[`c${i}`, formats[i](cell)]])))
            );
            await client.query(insert, [JSON.stringify(rows)]);
        }
    }
}

/** Makes the sequences of a table's columns continue after the rows just loaded. */
async function advanceSequences(client: Client, { name, columns }: Table): Promise<void> {
    const table = escapeIdentifier(name);
    for (const column of columns.filter(({ type }) => type === 'int32' || type === 'int64')) {
        const { rows: [{ sequence }] } = await client.query('SELECT pg_get_serial_sequence($1, $2) AS sequence', [table, column.name]);
        if (!sequence) continue;
        const value = escapeIdentifier(column.name);
        await client.query(`SELECT setval($1, coalesce(max(${value}), 1), max(${value}) IS NOT NULL) FROM ${table}`, [sequence]);
    }
}
