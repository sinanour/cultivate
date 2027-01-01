import { cpus } from 'os';
import { connectionConfig, createPrismaClient, getPrismaClient, disconnectPrisma } from '../../utils/prisma.client';

describe('Prisma Client', () => {
    describe('getPrismaClient', () => {
        it('should return a Prisma client instance', () => {
            const client = getPrismaClient();

            expect(client).toBeDefined();
            expect(client).toHaveProperty('$connect');
            expect(client).toHaveProperty('$disconnect');
        });

        it('should return the same instance on multiple calls (singleton)', () => {
            const client1 = getPrismaClient();
            const client2 = getPrismaClient();

            expect(client1).toBe(client2);
        });
    });

    describe('connectionConfig', () => {
        it('reads the address', () => {
            const { pool } = connectionConfig('postgresql://ana:s%40fe@db.example:5433/cultivate');
            expect(pool).toMatchObject({ user: 'ana', password: 's@fe', host: 'db.example', port: 5433, database: 'cultivate' });
        });

        it('reads a Unix socket, as the deployment uses', () => {
            const { pool } = connectionConfig('postgresql://apiuser@localhost/cultivate?host=/var/run/postgresql');
            expect(pool).toMatchObject({ user: 'apiuser', host: '/var/run/postgresql', database: 'cultivate' });
        });

        it("reads Prisma's parameters, and has Prisma's defaults", () => {
            const url = 'postgresql://ana@localhost/cultivate';
            expect(connectionConfig(`${url}?schema=app&connection_limit=3&pool_timeout=2`)).toMatchObject({
                schema: 'app',
                pool: { max: 3, connectionTimeoutMillis: 2000 },
            });
            expect(connectionConfig(url)).toMatchObject({
                schema: undefined,
                pool: { max: cpus().length * 2 + 1, connectionTimeoutMillis: 10_000 },
            });
        });

        it('does not verify the certificate for sslmode=require, like libpq', () => {
            expect(connectionConfig('postgresql://ana@localhost/cultivate?sslmode=require').pool.ssl).toEqual({ rejectUnauthorized: false });
        });
    });

    describe('createPrismaClient', () => {
        it('runs raw queries in the schema of the URL, in UTC', async () => {
            const url = process.env.DATABASE_URL!;
            process.env.DATABASE_URL = `${url.split('?')[0]}?schema=${encodeURIComponent('My "odd" schema')}`;
            const client = createPrismaClient();
            process.env.DATABASE_URL = url;
            try {
                const rows = await client.$queryRaw`SELECT current_setting('search_path') AS path, current_setting('TimeZone') AS zone`;
                expect(rows).toEqual([{ path: '"My ""odd"" schema"', zone: 'UTC' }]);
            } finally {
                await client.$disconnect();
            }
        });
    });

    describe('disconnectPrisma', () => {
        it('should disconnect the Prisma client', async () => {
            const client = getPrismaClient();
            const disconnectSpy = jest.spyOn(client, '$disconnect').mockResolvedValue();

            await disconnectPrisma();

            expect(disconnectSpy).toHaveBeenCalled();
            disconnectSpy.mockRestore();
        });
    });
});
