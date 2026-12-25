import { randomBytes } from 'crypto';
import { cp, mkdtemp, readdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { Client } from 'pg';
import { MIGRATIONS_DIR } from '../../services/backup/migrations';

const TEST_URL = 'postgresql://cultivate_user:cultivate_local_dev_password@localhost:5432/cultivate_test?schema=public';

/** The URL of a database that does not exist yet, for tests that replace all data and so cannot share the test database. */
export function isolatedDatabaseUrl(): string {
    const base = process.env.DATABASE_URL?.includes('test') ? process.env.DATABASE_URL : TEST_URL;
    return base.replace(/(\/)([^/?]+)(\?|$)/, `$1cultivate_test_backup_${randomBytes(4).toString('hex')}$3`);
}

export const databaseName = (url: string) => /\/([^/?]+)(\?|$)/.exec(url)![1];

async function asAdmin(url: string, work: (client: Client) => Promise<unknown>): Promise<void> {
    const client = new Client({ connectionString: url.replace(/\/[^/?]+(\?|$)/, '/postgres$1') });
    await client.connect();
    try {
        await work(client);
    } finally {
        await client.end();
    }
}

export async function dropDatabase(url: string): Promise<void> {
    await asAdmin(url, (client) => client.query(`DROP DATABASE IF EXISTS "${databaseName(url)}" WITH (FORCE)`));
}

/** Names of the databases a restore of this one has open or left behind. */
export async function stagingDatabases(url: string): Promise<string[]> {
    let names: string[] = [];
    await asAdmin(url, async (client) => {
        const { rows } = await client.query('SELECT datname FROM pg_database WHERE starts_with(datname, $1)', [`${databaseName(url)}_restore_`]);
        names = rows.map((row) => row.datname);
    });
    return names;
}

/** Creates the database with Prisma's own `migrate deploy`, from the given migrations. */
export function migrateDeploy(url: string, prismaDirectory = path.dirname(MIGRATIONS_DIR)): string {
    return execFileSync('npx', ['prisma', 'migrate', 'deploy', '--schema', path.join(prismaDirectory, 'schema.prisma')], {
        env: { ...process.env, DATABASE_URL: url },
        encoding: 'utf8',
        stdio: 'pipe',
    });
}

/** A copy of the prisma directory with only the migrations up to and including `last`. */
export async function prismaDirectoryUpTo(last: string): Promise<string> {
    const copy = await mkdtemp(path.join(tmpdir(), 'cultivate-prisma-'));
    await cp(path.dirname(MIGRATIONS_DIR), copy, { recursive: true });
    for (const name of await readdir(path.join(copy, 'migrations'))) {
        if (/^\d/.test(name) && name > last) await rm(path.join(copy, 'migrations', name), { recursive: true });
    }
    return copy;
}

export async function query<T extends object = Record<string, unknown>>(url: string, sql: string, values: unknown[] = []): Promise<T[]> {
    const client = new Client({ connectionString: url });
    await client.connect();
    try {
        const result = await client.query<T>(sql, values);
        return result.rows;
    } finally {
        await client.end();
    }
}

/** A copy of a database that nothing is connected to: much faster than migrating a new one. */
export async function cloneDatabase(template: string): Promise<string> {
    const url = isolatedDatabaseUrl();
    await asAdmin(url, (client) => client.query(`CREATE DATABASE "${databaseName(url)}" TEMPLATE "${databaseName(template)}"`));
    return url;
}
