import request from 'supertest';
import { UserRole } from '@prisma/client';
import { createPrismaClient } from '../../utils/prisma.client';
import * as bcrypt from 'bcrypt';
import app from '../../index';
import { createScopeFixture, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

// These tests make more requests than one user may in a minute
jest.mock('express-rate-limit', () => ({
    ...jest.requireActual('express-rate-limit'),
    __esModule: true,
    default: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const prisma = createPrismaClient();

describe('Saved reports', () => {
    let f: ScopeFixture;
    const users: Record<'other' | 'reader' | 'restricted', { id: string; token: string }> = {} as never;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'Reports');
        const passwordHash = await bcrypt.hash('secret-123', 4);
        for (const [key, role] of [['other', UserRole.EDITOR], ['reader', UserRole.READ_ONLY], ['restricted', UserRole.PII_RESTRICTED]] as const) {
            const email = `reports-${key}-${Date.now()}@test.com`;
            const user = await prisma.user.create({ data: { email, passwordHash, role } });
            const login = await request(app).post('/api/v1/auth/login').send({ email, password: 'secret-123' });
            users[key] = { id: user.id, token: login.body.data.tokens?.accessToken ?? login.body.data.accessToken };
        }
    });

    beforeEach(async () => {
        await prisma.savedReport.deleteMany({ where: { ownerId: { in: [f.adminId, f.editorId, users.other.id] } } });
    });

    afterAll(async () => {
        const ids = Object.values(users).map((u) => u.id);
        await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object, token = f.adminToken) => {
        const req = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
        return body ? req.send(body) : req;
    };
    const create = async (body: object = {}, token = f.adminToken) => {
        const res = await call('post', '/saved-reports', { name: 'Quarterly', reportType: 'ENGAGEMENT', filter: {}, ...body }, token);
        expect(res.status).toBe(201);
        return res.body.data;
    };
    const names = async (token: string, query = '') =>
        (await call('get', `/saved-reports${query}`, undefined, token)).body.data
            .filter((r: { owner: { id: string } }) => [f.adminId, f.editorId, users.other.id].includes(r.owner.id))
            .map((r: { name: string }) => r.name);

    it('creates, retrieves, lists, updates and removes a report', async () => {
        const filter = {
            dateRange: { type: 'relative', amount: 90, unit: 'day' },
            activityTypeIds: [f.activityTypeId, f.activityTypeId],
            venueIds: [f.venueA],
            populationIds: [f.populationId],
            groupBy: ['venue', 'activityType'],
        };
        const report = await create({ filter });
        expect(report).toMatchObject({
            name: 'Quarterly',
            isPublic: false,
            access: 'OWNER',
            shares: [],
            version: 1,
            filter: { ...filter, activityTypeIds: [f.activityTypeId], activityCategoryIds: [] },
            filterNames: { [f.activityTypeId]: f.activityTypeName, [f.populationId]: f.populationName },
        });
        expect((await call('get', `/saved-reports/${report.id}`)).body.data).toEqual(report);
        expect(await names(f.adminToken)).toEqual(['Quarterly']);
        expect(await names(f.adminToken, '?reportType=GROWTH')).toEqual([]);

        const updated = await call('put', `/saved-reports/${report.id}`, { name: 'Yearly', filter: {}, version: 1 });
        expect(updated.body.data).toMatchObject({ name: 'Yearly', version: 2, filter: { dateRange: null, venueIds: [], groupBy: [] } });

        expect((await call('delete', `/saved-reports/${report.id}`)).status).toBe(204);
        expect((await call('get', `/saved-reports/${report.id}`)).status).toBe(404);
    });

    it('stores absolute, relative, all-time and missing time ranges, and rejects invalid ones', async () => {
        const save = (dateRange: unknown) => call('post', '/saved-reports', { name: `R${Math.random()}`, reportType: 'GROWTH', filter: { dateRange } });
        const absolute = { type: 'absolute', startDate: '2026-01-01', endDate: '2026-03-31' };
        const relative = { type: 'relative', amount: 6, unit: 'month' };
        expect((await save(absolute)).body.data.filter.dateRange).toEqual(absolute);
        expect((await save(relative)).body.data.filter.dateRange).toEqual(relative);
        expect((await save({ type: 'allTime' })).body.data.filter.dateRange).toEqual({ type: 'allTime' });
        expect((await save(null)).body.data.filter.dateRange).toBeNull();

        for (const invalid of [
            { ...absolute, endDate: '2025-12-31' },
            { ...absolute, startDate: 'yesterday' },
            { ...relative, amount: 0 },
            { ...relative, unit: 'decade' },
        ]) {
            expect((await save(invalid)).body.code).toBe('VALIDATION_ERROR');
        }
    });

    it('validates the filter for the type of report', async () => {
        const growth = await create({ reportType: 'GROWTH', filter: { groupBy: 'ageCohort', period: 'WEEK' } });
        expect(growth.filter).toMatchObject({ groupBy: 'ageCohort', period: 'WEEK' });
        const res = await call('put', `/saved-reports/${growth.id}`, { filter: { groupBy: ['venue'] } });
        expect([res.status, res.body.code]).toEqual([400, 'VALIDATION_ERROR']);
        expect((await call('post', '/saved-reports', { name: 'X', reportType: 'ENGAGEMENT', filter: { venueIds: ['nope'] } })).status).toBe(400);
        expect((await call('post', '/saved-reports', { name: '  ', reportType: 'ENGAGEMENT', filter: {} })).status).toBe(400);
    });

    it('needs unique names per owner and type of report only', async () => {
        await create();
        const duplicate = await call('post', '/saved-reports', { name: ' Quarterly ', reportType: 'ENGAGEMENT', filter: {} });
        expect([duplicate.status, duplicate.body.code]).toEqual([400, 'DUPLICATE_NAME']);
        await create({ reportType: 'GROWTH' });
        await create({}, f.editorToken);
    });

    it('keeps private reports to their owner, even from administrators', async () => {
        const { id } = await create({}, f.editorToken);
        expect(await names(f.adminToken)).toEqual([]);
        expect((await call('get', `/saved-reports/${id}`)).status).toBe(404);
        expect((await call('put', `/saved-reports/${id}`, { name: 'Mine' })).status).toBe(404);
        expect((await call('delete', `/saved-reports/${id}`)).status).toBe(404);
    });

    it('lets everyone view, but not change, a public report', async () => {
        const { id } = await create({ isPublic: true });
        for (const token of [users.other.token, users.reader.token, users.restricted.token]) {
            const { data } = (await call('get', `/saved-reports/${id}`, undefined, token)).body;
            expect(data.access).toBe('VIEW');
            expect(data).not.toHaveProperty('shares');
            expect(await names(token)).toEqual(['Quarterly']);
            expect((await call('put', `/saved-reports/${id}`, { name: 'Mine' }, token)).status).toBe(403);
            expect((await call('delete', `/saved-reports/${id}`, undefined, token)).status).toBe(403);
        }
    });

    it('shares with chosen people for viewing or editing', async () => {
        const { id } = await create({ shares: [{ userId: f.editorId, access: 'EDIT' }, { userId: users.other.id, access: 'VIEW' }] });
        expect((await call('get', `/saved-reports/${id}`, undefined, users.reader.token)).status).toBe(404);

        expect((await call('get', `/saved-reports/${id}`, undefined, users.other.token)).body.data.access).toBe('VIEW');
        expect((await call('put', `/saved-reports/${id}`, { name: 'Mine' }, users.other.token)).status).toBe(403);

        const edited = await call('put', `/saved-reports/${id}`, { name: 'Edited', filter: { groupBy: ['venue'] } }, f.editorToken);
        expect(edited.body.data).toMatchObject({ name: 'Edited', access: 'EDIT', owner: { id: f.adminId } });

        // Editing is not owning
        expect((await call('put', `/saved-reports/${id}`, { isPublic: true }, f.editorToken)).status).toBe(403);
        expect((await call('put', `/saved-reports/${id}`, { shares: [] }, f.editorToken)).status).toBe(403);
        expect((await call('delete', `/saved-reports/${id}`, undefined, f.editorToken)).status).toBe(403);

        const stopped = await call('put', `/saved-reports/${id}`, { shares: [{ userId: users.other.id, access: 'EDIT' }] });
        expect(stopped.body.data.shares).toEqual([expect.objectContaining({ userId: users.other.id, access: 'EDIT' })]);
        expect((await call('get', `/saved-reports/${id}`, undefined, f.editorToken)).status).toBe(404);
        expect((await call('get', `/saved-reports/${id}`)).body.data.access).toBe('OWNER');
    });

    it('rejects sharing with the owner, twice with one person, or with nobody who exists', async () => {
        const { id } = await create();
        const share = (...userIds: string[]) => call('put', `/saved-reports/${id}`, { shares: userIds.map((userId) => ({ userId, access: 'VIEW' })) });
        expect((await share(f.adminId)).status).toBe(400);
        expect((await share(f.editorId, f.editorId)).status).toBe(400);
        expect((await share(f.venueA)).body.code).toBe('INVALID_REFERENCE');
    });

    it('never lets read-only roles create, edit or look up people', async () => {
        const { id } = await create({ shares: [{ userId: users.reader.id, access: 'EDIT' }, { userId: users.restricted.id, access: 'EDIT' }] });
        for (const { token } of [users.reader, users.restricted]) {
            expect((await call('get', `/saved-reports/${id}`, undefined, token)).body.data.access).toBe('VIEW');
            expect((await call('post', '/saved-reports', { name: 'X', reportType: 'GROWTH', filter: {} }, token)).status).toBe(403);
            expect((await call('put', `/saved-reports/${id}`, { name: 'X' }, token)).status).toBe(403);
            expect((await call('get', '/saved-reports/shareable-users', undefined, token)).status).toBe(403);
        }
        expect((await request(app).get('/api/v1/saved-reports')).status).toBe(401);
    });

    it('lists the people a report can be shared with', async () => {
        const { data } = (await call('get', '/saved-reports/shareable-users', undefined, f.editorToken)).body;
        const find = (id: string) => data.find((u: { id: string }) => u.id === id);
        expect(find(f.editorId)).toBeUndefined();
        expect(find(f.adminId)).toMatchObject({ canEdit: true });
        expect(find(users.reader.id)).toMatchObject({ canEdit: false });
        expect(find(f.adminId)).not.toHaveProperty('passwordHash');
    });

    it('does not name venues the viewer may not see, or owners by email to read-only roles', async () => {
        const { id } = await create({ isPublic: true, filter: { venueIds: [f.venueA, f.venueB] } });
        const view = async (token: string) => (await call('get', `/saved-reports/${id}`, undefined, token)).body.data;
        expect(Object.keys((await view(f.adminToken)).filterNames).sort()).toEqual([f.venueA, f.venueB].sort());
        expect(Object.keys((await view(f.editorToken)).filterNames)).toEqual([f.venueA]); // restricted to city A
        const restricted = await view(users.restricted.token);
        expect(restricted.filterNames).toEqual({});
        expect(restricted.owner.name).toBeNull();
    });

    it('refuses to overwrite a change made since', async () => {
        const { id } = await create({ shares: [{ userId: f.editorId, access: 'EDIT' }] });
        await call('put', `/saved-reports/${id}`, { name: 'Theirs', version: 1 }, f.editorToken);
        const res = await call('put', `/saved-reports/${id}`, { name: 'Mine', version: 1 });
        expect([res.status, res.body.code]).toEqual([409, 'VERSION_CONFLICT']);
        expect(await names(f.adminToken)).toEqual(['Theirs']);
    });

    describe('undo', () => {
        const undo = async (token = f.adminToken) => {
            const { id } = (await call('get', '/undo', undefined, token)).body.data;
            return call('post', '/undo', { id }, token);
        };

        it('restores a removed report with its shares', async () => {
            const { id } = await create({ filter: { venueIds: [f.venueA] }, shares: [{ userId: f.editorId, access: 'EDIT' }] });
            const before = (await call('get', `/saved-reports/${id}`)).body.data;
            await call('delete', `/saved-reports/${id}`);
            expect((await undo()).body.data.label).toBe('Removed saved report “Quarterly”');
            expect((await call('get', `/saved-reports/${id}`)).body.data).toEqual({ ...before, version: before.version + 1 });
        });

        it('restores changed filters and shares, and removes a created report', async () => {
            const { id } = await create({ shares: [{ userId: f.editorId, access: 'VIEW' }] });
            await call('put', `/saved-reports/${id}`, { filter: { groupBy: ['venue'] }, shares: [{ userId: users.other.id, access: 'EDIT' }] });
            expect((await undo()).status).toBe(200);
            const { data } = (await call('get', `/saved-reports/${id}`)).body;
            expect(data.filter.groupBy).toEqual([]);
            expect(data.shares).toEqual([expect.objectContaining({ userId: f.editorId, access: 'VIEW' })]);

            const created = await create({ name: 'New' });
            expect((await undo()).body.data.removedIds).toEqual([created.id]);
        });

        it('cannot be used to change a report after losing access to it', async () => {
            const { id } = await create({ shares: [{ userId: f.editorId, access: 'EDIT' }] });
            await call('put', `/saved-reports/${id}`, { name: 'Edited' }, f.editorToken);
            await call('put', `/saved-reports/${id}`, { shares: [] });
            expect((await undo(f.editorToken)).body.code).toBe('UNDO_CONFLICT');
        });
    });

    it('removes the reports and shares of a user whose account is removed', async () => {
        const gone = await prisma.user.create({ data: { email: `gone-${Date.now()}@test.com`, passwordHash: 'x', role: 'EDITOR' } });
        const owned = await prisma.savedReport.create({ data: { name: 'Theirs', reportType: 'GROWTH', ownerId: gone.id, filter: {} } });
        const { id } = await create({ shares: [{ userId: gone.id, access: 'VIEW' }] });
        expect((await call('delete', `/users/${gone.id}`)).status).toBe(204);
        expect(await prisma.savedReport.findUnique({ where: { id: owned.id } })).toBeNull();
        expect((await call('get', `/saved-reports/${id}`)).body.data.shares).toEqual([]);
    });
});
