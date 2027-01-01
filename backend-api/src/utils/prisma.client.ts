import './load-env';
import { cpus } from 'os';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { escapeIdentifier, type PoolConfig } from 'pg';
import { parse, toClientConfig } from 'pg-connection-string';
import { logger } from './logger';

// Create a singleton Prisma client instance
let prisma: PrismaClient;

/** Seconds to wait for a connection, unless DATABASE_URL has a pool_timeout. */
const DEFAULT_POOL_TIMEOUT = 10;

/** A whole number from the URL's query, or the fallback when it has none. */
function numberParam(params: URLSearchParams, name: string, fallback: number): number {
    const value = Number.parseInt(params.get(name) ?? '', 10);
    return Number.isNaN(value) ? fallback : value;
}

/**
 * How to connect to DATABASE_URL. The URL may have Prisma's own parameters (schema, connection_limit, pool_timeout),
 * which the pg driver does not know.
 */
export function connectionConfig(url: string): { pool: PoolConfig; schema?: string } {
    const params = new URLSearchParams(url.split('?')[1] ?? '');
    const schema = params.get('schema') ?? undefined;
    // libpq's sslmode, in which "require" does not verify the server's certificate (see also PostgresDatabase)
    const config = toClientConfig(parse(url, { useLibpqCompat: true }));
    // The adapter reads and writes every timestamp as UTC
    const options = [config.options, '-c TimeZone=UTC'];
    // For raw queries, which name tables without a schema. PostgreSQL splits the options at spaces that are not escaped
    if (schema) options.push(`-c search_path=${escapeIdentifier(schema).replace(/[\\ ]/g, '\\$&')}`);
    return {
        schema,
        pool: {
            ...config,
            options: options.filter(Boolean).join(' '),
            max: numberParam(params, 'connection_limit', cpus().length * 2 + 1),
            connectionTimeoutMillis: numberParam(params, 'pool_timeout', DEFAULT_POOL_TIMEOUT) * 1000,
        },
    };
}

/** A new client for DATABASE_URL. The application shares one: see getPrismaClient. */
export function createPrismaClient(): PrismaClient {
    const { pool, schema } = connectionConfig(process.env.DATABASE_URL ?? '');
    return new PrismaClient({
        adapter: new PrismaPg(pool, {
            schema,
            onPoolError: (error) => logger.error('Idle database connection failed:', error),
        }),
        log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
    });
}

export function getPrismaClient(): PrismaClient {
    if (!prisma) {
        prisma = createPrismaClient();
    }
    return prisma;
}

export async function disconnectPrisma(): Promise<void> {
    if (prisma) {
        await prisma.$disconnect();
    }
}
