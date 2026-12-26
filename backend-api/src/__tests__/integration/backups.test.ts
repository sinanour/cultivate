import type { Application } from 'express';
import { randomBytes } from 'crypto';
import { mkdtemp, readdir, rm } from 'fs/promises';
import { request as httpRequest } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import path from 'path';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { dropDatabase, isolatedDatabaseUrl, query } from '../helpers/isolated-database.helper';

// A restore replaces all data, so these tests have a database of their own. The set-up migrates it (setup.ts), and the
// application is loaded afterwards, so that it connects to it.
const url = isolatedDatabaseUrl();
process.env.DATABASE_URL = url;

jest.setTimeout(60_000);

const PASSWORD = 'Passw0rd!Passw0rd!';

describe('Backups API', () => {
    let app: Application;
    let directory: string;
    let disconnect: () => Promise<void>;
    let admin: string;

    const api = (method: 'get' | 'post' | 'put' | 'delete', route: string, token = admin) =>
        request(app)[method](`/api/v1${route}`).set('Authorization', `Bearer ${token}`);

    async function login(email: string): Promise<{ accessToken: string; refreshToken: string }> {
        const response = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
        expect(response.status).toBe(200);
        return response.body.data;
    }

    /** Follows an operation without a token, as the web app does. */
    async function finished(id: string) {
        for (; ;) {
            const { status, body } = await request(app).get(`/api/v1/backups/operations/${id}`);
            expect(status).toBe(200);
            if (body.data.state !== 'RUNNING') return body.data;
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    }

    async function backUp(): Promise<string> {
        const response = await api('post', '/backups');
        expect(response.status).toBe(202);
        const operation = await finished(response.body.data.id);
        expect(operation).toMatchObject({ type: 'BACKUP', state: 'SUCCEEDED', error: null });
        return operation.backupId;
    }

    beforeAll(async () => {
        directory = await mkdtemp(path.join(tmpdir(), 'cultivate-backups-api-'));
        process.env.BACKUP_DIR = directory;
        app = (await import('../../index')).default;
        disconnect = (await import('../../utils/prisma.client')).disconnectPrisma;
        const hash = await (await import('bcrypt')).hash(PASSWORD, 4);
        for (const [id, role] of [['admin', 'ADMINISTRATOR'], ['editor', 'EDITOR'], ['reader', 'READ_ONLY'], ['pii', 'PII_RESTRICTED']]) {
            await query(url, `INSERT INTO users (id, email, "passwordHash", role, "updatedAt") VALUES ($1, $1 || '@example.com', $2, $3::"UserRole", now())`, [id, hash, role]);
        }
        admin = (await login('admin@example.com')).accessToken;
    });
    afterAll(async () => {
        await disconnect();
        await dropDatabase(url);
        await rm(directory, { recursive: true, force: true });
    });

    it('is for administrators only', async () => {
        const routes = [['get', '/backups'], ['post', '/backups'], ['put', '/backups/settings'], ['delete', '/backups/x'], ['post', '/backups/x/restore'],
            ['get', '/backups/x/archive'], ['post', '/backups/import']] as const;
        for (const [method, route] of routes) {
            expect((await request(app)[method](`/api/v1${route}`)).status).toBe(401);
        }
        for (const email of ['editor@example.com', 'reader@example.com', 'pii@example.com']) {
            const { accessToken } = await login(email);
            for (const [method, route] of routes) expect((await api(method, route, accessToken)).status).toBe(403);
        }
    });

    it('refuses connected apps, whatever their scopes', async () => {
        const { mcpResourceUrl } = await import('../../utils/public-url');
        await query(url, `INSERT INTO oauth_clients (id, name) VALUES ('app', 'App')`);
        await query(url, `INSERT INTO oauth_grants (id, "clientId", "userId", scope, resource, "refreshTokenHash", "refreshTokenExpiresAt")
            VALUES ('grant', 'app', 'admin', 'cultivate:read cultivate:write', $1, 'x', now() + interval '1 day')`, [mcpResourceUrl()]);
        const token = jwt.sign(
            { userId: 'admin', email: 'admin@example.com', role: 'ADMINISTRATOR', token_use: 'oauth_access', scope: 'cultivate:read cultivate:write', gid: 'grant', authorizedAreaIds: [], readOnlyAreaIds: [], hasGeographicRestrictions: false },
            process.env.JWT_SECRET!, { audience: mcpResourceUrl(), expiresIn: '1h' });
        expect((await api('get', '/venues', token)).status).toBe(200);
        const response = await api('get', '/backups', token);
        expect([response.status, response.body.code]).toEqual([403, 'SESSION_REQUIRED']);
        for (const refused of [await api('get', '/backups/x/archive', token), await api('post', '/backups/import', token)]) {
            expect([refused.status, refused.body.code]).toEqual([403, 'SESSION_REQUIRED']);
        }
    });

    it('shows the default policy, and changes it', async () => {
        const before = await api('get', '/backups');
        expect(before.status).toBe(200);
        expect(before.body.data).toMatchObject({ settings: { enabled: true, frequency: 'DAILY', hour: 0, timeZone: 'UTC', retentionDays: 7 }, backups: [], operation: null });

        const settings = { enabled: true, frequency: 'EVERY_6_HOURS', hour: 2, timeZone: 'America/New_York', retentionDays: 30 };
        expect((await api('put', '/backups/settings').send(settings)).body.data).toEqual(settings);
        expect((await api('get', '/backups')).body.data.settings).toEqual(settings);

        const refused = [
            { retentionDays: 0 }, { retentionDays: 3651 }, { retentionDays: 1.5 }, { frequency: 'YEARLY' }, { enabled: 'yes' },
            { hour: -1 }, { hour: 24 }, { hour: 1.5 }, { hour: undefined }, { timeZone: 'Mars/Olympus' }, { timeZone: '' }, { timeZone: undefined },
        ];
        for (const bad of refused) {
            expect((await api('put', '/backups/settings').send({ ...settings, ...bad })).status).toBe(400);
        }
    });

    it('takes, lists and deletes backups', async () => {
        const id = await backUp();
        const [backup] = (await api('get', '/backups')).body.data.backups;
        expect(backup).toMatchObject({ id, kind: 'MANUAL', createdBy: 'admin@example.com', compatibility: { status: 'CURRENT' } });
        expect(backup.rows).toBeGreaterThan(4);

        expect((await api('delete', `/backups/${id}`)).status).toBe(204);
        expect((await api('delete', `/backups/${id}`)).status).toBe(404);
        expect((await api('delete', '/backups/..%2F..')).status).toBe(404);
        expect((await api('get', '/backups')).body.data.backups).toEqual([]);

        const log = await query<{ actionType: string }>(url, `SELECT "actionType" FROM audit_logs WHERE "entityType" = 'BACKUP' ORDER BY timestamp`);
        expect(log.map((l) => l.actionType)).toEqual(['UPDATE_BACKUP_SETTINGS', 'CREATE_BACKUP', 'DELETE_BACKUP']);
    });

    it('goes full circle: change data, restore, sign in again, and restore the safety backup', async () => {
        const create = (name: string) => api('post', '/roles').send({ name });
        const roles = async () => (await query<{ name: string }>(url, 'SELECT name FROM roles ORDER BY name')).map((r) => r.name);
        expect((await create('Before')).status).toBe(201);
        const id = await backUp();
        expect((await create('After')).status).toBe(201);
        await query(url, `INSERT INTO users (id, email, "passwordHash", role, "updatedAt") VALUES ('later', 'later@example.com', 'x', 'EDITOR', now())`);

        const { accessToken: editor, refreshToken } = await login('editor@example.com');
        const started = await api('post', `/backups/${id}/restore`);
        expect(started.status).toBe(202);
        const blocked = await api('get', '/roles', editor);
        expect([blocked.status, blocked.body.code]).toEqual([503, 'MAINTENANCE']);
        expect(blocked.headers['retry-after']).toBeDefined();
        expect((await request(app).get('/health')).status).toBe(200);

        expect(await finished(started.body.data.id)).toMatchObject({ type: 'RESTORE', state: 'SUCCEEDED', backupId: id, error: null });
        expect(await roles()).toEqual(['Before']);
        expect(await query(url, `SELECT id FROM users WHERE id = 'later'`)).toEqual([]);

        // Everyone is signed out, on every kind of token
        expect((await api('get', '/roles', editor)).body.code).toBe('TOKEN_INVALIDATED');
        expect((await api('get', '/backups')).status).toBe(401);
        expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken })).status).toBe(401);

        // Tokens count whole seconds, so one from the second of the restore would still be refused
        await new Promise((resolve) => setTimeout(resolve, 1000));
        admin = (await login('admin@example.com')).accessToken;
        const { backups, settings } = (await api('get', '/backups')).body.data;
        expect(settings).toEqual({ enabled: true, frequency: 'EVERY_6_HOURS', hour: 2, timeZone: 'America/New_York', retentionDays: 30 });
        const safety = backups.find((b: { kind: string }) => b.kind === 'PRE_RESTORE');
        expect(safety).toMatchObject({ createdBy: 'admin@example.com' });
        const [log] = await query(url, `SELECT "userId", "entityId", details FROM audit_logs WHERE "actionType" = 'RESTORE_BACKUP'`);
        expect(log).toEqual({ userId: 'admin', entityId: id, details: { safetyBackupId: safety.id, email: 'admin@example.com' } });

        // The API works as before on the restored data, and the restore itself can be reverted
        expect((await create('New')).status).toBe(201);
        const back = await api('post', `/backups/${safety.id}/restore`);
        expect(await finished(back.body.data.id)).toMatchObject({ state: 'SUCCEEDED' });
        expect(await roles()).toEqual(['After', 'Before']);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        admin = (await login('admin@example.com')).accessToken;
    });

    describe('moving a backup to another installation', () => {
        const download = (id: string) =>
            api('get', `/backups/${id}/archive`).buffer(true).parse((res, callback) => {
                const chunks: Buffer[] = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => callback(null, Buffer.concat(chunks)));
            });
        const upload = (file: Buffer, type = 'application/gzip') => api('post', '/backups/import').set('Content-Type', type).send(file);
        const volume = async () => (await readdir(directory)).sort();
        /** Another installation: a database without this one's data, and a volume without its backups. */
        const reset = async (id: string) => {
            await api('delete', `/backups/${id}`).expect(204);
            await query(url, `DELETE FROM roles`);
            await query(url, `INSERT INTO roles (id, name, "updatedAt") VALUES ('theirs', 'Theirs', now())`);
            await query(url, `DELETE FROM users WHERE id = 'editor'`);
        };

        it('downloads, uploads, and restores it there', async () => {
            await api('post', '/roles').send({ name: 'Moved' }).expect(201);
            const id = await backUp();
            const downloaded = await download(id);
            expect(downloaded.status).toBe(200);
            expect(downloaded.headers).toMatchObject({
                'content-type': 'application/gzip',
                'content-disposition': `attachment; filename="cultivate-backup-${id}.tar.gz"`,
                'cache-control': expect.stringContaining('no-store'),
            });

            await reset(id);
            const imported = await upload(downloaded.body);
            expect(imported.status).toBe(201);
            expect(imported.body).toMatchObject({
                success: true, data: { id, kind: 'MANUAL', compatibility: { status: 'CURRENT' }, imported: { by: 'admin@example.com' } },
            });
            const listed = (await api('get', '/backups')).body.data.backups;
            expect(listed.find((b: { id: string }) => b.id === id)).toEqual(imported.body.data);
            // Nothing is restored yet
            expect(await query(url, `SELECT name FROM roles`)).toEqual([{ name: 'Theirs' }]);

            const again = await upload(downloaded.body);
            expect([again.status, again.body.code]).toEqual([409, 'BACKUP_EXISTS']);

            const started = await api('post', `/backups/${id}/restore`);
            expect(await finished(started.body.data.id)).toMatchObject({ state: 'SUCCEEDED', backupId: id });
            const names = (await query<{ name: string }>(url, `SELECT name FROM roles`)).map((r) => r.name);
            expect(names).toContain('Moved');
            expect(names).not.toContain('Theirs');
            await new Promise((resolve) => setTimeout(resolve, 1000));
            // An account that only the backup has
            await login('editor@example.com');
            admin = (await login('admin@example.com')).accessToken;

            const log = await query<{ actionType: string; entityId: string }>(url, `SELECT "actionType", "entityId" FROM audit_logs WHERE "actionType" = 'RESTORE_BACKUP' AND "entityId" = $1`, [id]);
            expect(log).toHaveLength(1);
        });

        it('says what is wrong with a file, and keeps nothing of it', async () => {
            const before = await volume();
            const refused = await upload(Buffer.from('not a backup'));
            expect([refused.status, refused.body.code]).toEqual([400, 'INVALID_BACKUP_ARCHIVE']);
            expect(refused.body.message).toContain('not a gzipped tarball');
            // Large enough that most of it arrives after it is refused
            const large = await upload(randomBytes(20 * 1024 * 1024));
            expect([large.status, large.body.code]).toEqual([400, 'INVALID_BACKUP_ARCHIVE']);
            for (const type of ['application/json', 'text/csv']) expect((await upload(Buffer.from('{}'), type)).status).toBe(415);
            expect(await volume()).toEqual(before);
            expect(await query(url, `SELECT 1 FROM audit_logs WHERE "actionType" = 'IMPORT_BACKUP' AND timestamp > now() - interval '1 second'`)).toEqual([]);
        });

        it('deletes an upload that is cancelled, and goes on working', async () => {
            const before = await volume();
            const server = app.listen(0);
            try {
                const { port } = server.address() as AddressInfo;
                const id = (await api('get', '/backups')).body.data.backups[0].id;
                const file: Buffer = (await download(id)).body;
                const req = httpRequest({
                    port, method: 'POST', path: '/api/v1/backups/import',
                    headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/gzip', 'Content-Length': file.length },
                });
                req.on('error', () => undefined);
                req.write(file.subarray(0, 100));
                while ((await volume()).length === before.length) await new Promise((resolve) => setTimeout(resolve, 10));
                req.destroy();
                while ((await volume()).length > before.length) await new Promise((resolve) => setTimeout(resolve, 10));
            } finally {
                server.close();
            }
            expect(await volume()).toEqual(before);
            expect((await api('get', '/backups')).status).toBe(200);
        });

        it('refuses a file that is too large without waiting for it', async () => {
            const server = app.listen(0);
            try {
                const { port } = server.address() as AddressInfo;
                const response = await new Promise<{ status?: number; body: string }>((resolve, reject) => {
                    const req = httpRequest({
                        port, method: 'POST', path: '/api/v1/backups/import',
                        headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/gzip', 'Content-Length': 2 * 1024 ** 3 },
                    }, (res) => {
                        let body = '';
                        res.on('data', (chunk) => (body += chunk));
                        res.on('end', () => {
                            resolve({ status: res.statusCode, body });
                            req.destroy();
                        });
                    });
                    req.on('error', reject);
                    req.write('x');
                });
                expect(response.status).toBe(413);
                expect(JSON.parse(response.body)).toMatchObject({ code: 'BACKUP_TOO_LARGE', message: expect.stringContaining('1024 MB') });
            } finally {
                server.close();
            }
        });

        it('does not send a damaged or unknown backup', async () => {
            const id = await backUp();
            await rm(path.join(directory, id, 'tables', 'roles.parquet'));
            const damaged = await api('get', `/backups/${id}/archive`);
            expect([damaged.status, damaged.body.code]).toEqual([409, 'BACKUP_DAMAGED']);
            expect(damaged.headers['content-disposition']).toBeUndefined();
            expect((await api('get', '/backups/nope/archive')).status).toBe(404);
        });
    });

    it('refuses to restore an unknown backup', async () => {
        expect((await api('post', '/backups/20260101T000000Z-manual-00000000/restore')).status).toBe(404);
        expect((await request(app).get('/api/v1/backups/operations/unknown')).status).toBe(404);
    });
});
