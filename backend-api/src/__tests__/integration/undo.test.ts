import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import app from '../../index';
import { findUndoRoute } from '../../middleware/undo-recorder.middleware';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

// These tests make more requests than one user may in a minute
jest.mock('express-rate-limit', () => {
    const unlimited = () => (_req: unknown, _res: unknown, next: () => void) => next();
    return { ...jest.requireActual('express-rate-limit'), __esModule: true, default: unlimited, rateLimit: unlimited };
});

const prisma = new PrismaClient();

/** The parts of Express's router internals this test walks to list the API's routes. */
interface RouteInfo {
    path: string;
    methods: Record<string, boolean>;
}
interface RouterLayer {
    name: string;
    regexp: RegExp;
    handle: { stack?: RouterLayer[] };
    route?: RouteInfo;
}

describe('Undo', () => {
    let f: ScopeFixture;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'Undo');
    });

    beforeEach(async () => {
        await prisma.undoRecord.deleteMany({ where: { userId: { in: [f.editorId, f.adminId] } } });
    });

    afterAll(async () => {
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object, options: { token?: string; group?: string } = {}) => {
        const req = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${options.token ?? f.adminToken}`);
        if (options.group) req.set('X-Change-Group', options.group);
        return body ? req.send(body) : req;
    };
    const latest = async (token = f.adminToken) => (await call('get', '/undo', undefined, { token })).body.data;
    const undo = async (token = f.adminToken) => call('post', '/undo', { id: (await latest(token)).id }, { token });
    const redo = async (token = f.adminToken) => call('post', '/undo/redo', { id: (await latest(token)).id }, { token });

    /** Everything about the given records, except versions, which keep rising. */
    const state = async (ids: { participants?: string[]; activities?: string[]; venues?: string[]; areas?: string[] }) => {
        const orderBy = { id: 'asc' as const };
        const strip = <T extends { version: number }>(rows: T[]) => rows.map(({ version: _version, ...row }) => row);
        return {
            participants: strip(await prisma.participant.findMany({
                where: { id: { in: ids.participants ?? [] } }, orderBy,
                include: { addressHistory: { orderBy }, assignments: { orderBy }, participantPopulations: { orderBy } },
            })),
            activities: strip(await prisma.activity.findMany({
                where: { id: { in: ids.activities ?? [] } }, orderBy,
                include: { activityVenueHistory: { orderBy }, assignments: { orderBy } },
            })),
            venues: strip(await prisma.venue.findMany({
                where: { id: { in: ids.venues ?? [] } }, orderBy,
                include: { activityVenueHistory: { orderBy }, participantAddressHistory: { orderBy } },
            })),
            areas: strip(await prisma.geographicArea.findMany({
                where: { id: { in: ids.areas ?? [] } }, orderBy,
                include: { userGeographicAuthorizations: { orderBy } },
            })),
        };
    };

    const role = () => prisma.role.upsert({ where: { name: `Role ${f.suffix}` }, create: { name: `Role ${f.suffix}` }, update: {} });
    afterAll(() => prisma.role.deleteMany({ where: { name: `Role ${f.suffix}` } }));

    it('has nothing to undo at first', async () => {
        const res = await call('get', '/undo');
        expect(res.status).toBe(200);
        expect(res.body.data).toBeNull();
        expect((await call('post', '/undo', { id: f.venueA })).body.code).toBe('UNDO_UNAVAILABLE');
    });

    it('undoes an update once, keeping exact coordinates and raising the version', async () => {
        await prisma.venue.update({ where: { id: f.venueA }, data: { latitude: 51.04472345, longitude: -114.07188123 } });
        const before = await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA } });

        const res = await call('put', `/venues/${f.venueA}`, { name: `Renamed ${f.suffix}`, latitude: 1.5, longitude: null });
        expect(res.status).toBe(200);
        expect((await latest()).label).toBe(`Updated venue “${before.name}”`);

        const undone = await undo();
        expect(undone.status).toBe(200);
        expect(undone.body.data).toMatchObject({ label: `Updated venue “${before.name}”`, removedIds: [], next: { action: 'redo' } });
        expect(await prisma.venue.findUnique({ where: { id: f.venueA } })).toEqual({ ...before, version: before.version + 2 });
        expect(await latest()).toMatchObject({ id: undone.body.data.next.id, label: `Updated venue “${before.name}”`, action: 'redo' });
        expect((await call('post', '/undo', { id: undone.body.data.next.id })).body.code).toBe('UNDO_UNAVAILABLE');
    });

    it('redoes an undone change, and can undo it again', async () => {
        const original = await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA } });
        await call('put', `/venues/${f.venueA}`, { address: 'Redone' });
        expect((await latest()).action).toBe('undo');
        await undo();
        expect((await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA } })).address).toBe(original.address);

        const redone = await redo();
        expect(redone.status).toBe(200);
        expect(redone.body.data).toMatchObject({ label: `Updated venue “${original.name}”`, removedIds: [], next: { action: 'undo' } });
        const after = await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA } });
        expect(after.address).toBe('Redone');
        expect(after.version).toBe(original.version + 3);
        expect((await call('post', '/undo/redo', { id: redone.body.data.next.id })).body.code).toBe('UNDO_UNAVAILABLE');

        expect((await undo()).status).toBe(200);
        expect((await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA } })).address).toBe(original.address);
    });

    it('offers no redo after a new change', async () => {
        await call('put', `/venues/${f.venueA}`, { address: 'Undone' });
        await undo();
        await call('put', `/venues/${f.venueA}`, { address: 'Newer' });
        expect((await latest()).action).toBe('undo');
        expect((await redo()).body.code).toBe('UNDO_UNAVAILABLE');
    });

    it('refuses to redo over a later change by someone else', async () => {
        await call('put', `/venues/${f.venueA}`, { address: 'Mine' });
        await undo();
        await call('put', `/venues/${f.venueA}`, { address: 'Theirs' }, { token: f.editorToken });
        const res = await redo();
        expect(res.body.code).toBe('UNDO_CONFLICT');
        expect(res.body.message).toMatch(/can no longer be redone/);
        expect((await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA } })).address).toBe('Theirs');
        expect(await latest()).toBeNull();
    });

    it('offers only the most recent change, and only to the user who made it', async () => {
        await call('put', `/venues/${f.venueA}`, { address: 'First' });
        await call('put', `/venues/${f.venueA}`, { address: 'Second' });
        const { id } = await latest();
        expect(await latest(f.editorToken)).toBeNull();
        expect((await call('post', '/undo', { id }, { token: f.editorToken })).status).toBe(409);

        await undo();
        expect((await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA } })).address).toBe('First');
        expect((await call('post', '/undo', { id })).body.code).toBe('UNDO_UNAVAILABLE');
    });

    it('undoes only once when asked twice at the same time', async () => {
        await call('put', `/venues/${f.venueA}`, { address: 'Twice' });
        const { id } = await latest();
        const statuses = (await Promise.all([call('post', '/undo', { id }), call('post', '/undo', { id })])).map((r) => r.status);
        expect(statuses.sort()).toEqual([200, 409]);
    });

    it('refuses to overwrite a later change by someone else', async () => {
        await call('put', `/venues/${f.venueA}`, { address: 'Mine' });
        await call('put', `/venues/${f.venueA}`, { address: 'Theirs' }, { token: f.editorToken });
        const res = await undo();
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('UNDO_CONFLICT');
        expect((await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA } })).address).toBe('Theirs');
        expect(await latest()).toBeNull();
    });

    it('keeps the previous change when a request fails', async () => {
        await call('put', `/venues/${f.venueA}`, { address: 'Kept' });
        const { id } = await latest();
        expect((await call('put', `/venues/${f.venueA}`, { version: 9999, address: 'Stale' })).status).toBe(409);
        expect((await latest()).id).toBe(id);
    });

    it('undoes a bulk edit of fields, homes and populations', async () => {
        const ids = [f.pA, f.pB, f.pNone];
        const before = await state({ participants: ids });
        const res = await call('patch', '/participants/bulk', {
            ids,
            changes: { homeVenueId: f.venueA2, addPopulationIds: [f.populationId], dateOfRegistration: '2025-01-01T00:00:00.000Z' },
        });
        expect(res.status).toBe(200);
        expect(await state({ participants: ids })).not.toEqual(before);
        expect((await latest()).label).toBe('Updated 3 participants');
        expect((await undo()).status).toBe(200);
        expect(await state({ participants: ids })).toEqual(before);
    });

    it('undoes a bulk delete, with everything that was deleted along', async () => {
        const { id: roleId } = await role();
        await prisma.assignment.createMany({
            data: [f.pA, f.pB].map((participantId) => ({ participantId, activityId: f.actA, roleId, notes: 'Brings “tea”', effectiveFrom: day('2025-02-01') })),
        });
        const before = await state({ participants: [f.pA, f.pB], activities: [f.actA, f.actB] });

        expect((await call('post', '/participants/bulk-delete', { ids: [f.pA, f.pB] })).status).toBe(200);
        expect(await prisma.assignment.count({ where: { activityId: f.actA } })).toBe(0);
        expect((await undo()).status).toBe(200);
        expect(await state({ participants: [f.pA, f.pB], activities: [f.actA, f.actB] })).toEqual(before);

        expect((await call('post', '/activities/bulk-delete', { ids: [f.actA, f.actB] })).status).toBe(200);
        expect((await undo()).status).toBe(200);
        expect(await state({ participants: [f.pA, f.pB], activities: [f.actA, f.actB] })).toEqual(before);
    });

    it('refuses to restore a record whose email address was taken', async () => {
        const email = `undo-${Date.now()}@test.com`;
        const p = await prisma.participant.create({ data: { name: `Leaver ${f.suffix}`, email } });
        await call('delete', `/participants/${p.id}`);
        await prisma.participant.create({ data: { name: `Joiner ${f.suffix}`, email } });
        expect((await undo()).body.code).toBe('UNDO_CONFLICT');
        expect(await prisma.participant.count({ where: { id: p.id } })).toBe(0);
    });

    it('undoes the creation of a record, and says which record is gone', async () => {
        const created = await call('post', '/venues', { name: `New ${f.suffix}`, address: 'A', geographicAreaId: f.cityA });
        expect((await latest()).label).toBe(`Created venue “New ${f.suffix}”`);
        expect((await undo()).body.data.removedIds).toEqual([created.body.data.id]);
        expect(await prisma.venue.count({ where: { id: created.body.data.id } })).toBe(0);

        expect((await redo()).body.data.removedIds).toEqual([]);
        expect((await prisma.venue.findUniqueOrThrow({ where: { id: created.body.data.id } })).name).toBe(`New ${f.suffix}`);
        expect((await undo()).body.data.removedIds).toEqual([created.body.data.id]);
    });

    it('redoes a removal, and says which record is gone', async () => {
        const created = (await call('post', '/roles', { name: `Removed ${f.suffix}` })).body.data;
        await call('delete', `/roles/${created.id}`);
        await undo();
        expect(await prisma.role.count({ where: { id: created.id } })).toBe(1);
        expect((await redo()).body.data.removedIds).toEqual([created.id]);
        expect(await prisma.role.count({ where: { id: created.id } })).toBe(0);
    });

    it('refuses to undo the creation of a record that is in use, even when the database would cascade', async () => {
        const { id: roleId } = await role();
        const p = (await call('post', '/participants', { name: `Used ${f.suffix}` })).body.data;
        await prisma.assignment.create({ data: { participantId: p.id, activityId: f.actB, roleId } });
        expect((await undo()).body.code).toBe('UNDO_CONFLICT');
        expect(await prisma.assignment.count({ where: { participantId: p.id } })).toBe(1);

        const area = (await call('post', '/geographic-areas', { name: `Area ${f.suffix}`, areaType: 'CITY' })).body.data;
        const child = await prisma.geographicArea.create({ data: { name: `Child ${f.suffix}`, areaType: 'CITY', parentGeographicAreaId: area.id } });
        expect((await undo()).body.code).toBe('UNDO_CONFLICT');
        expect((await prisma.geographicArea.findUniqueOrThrow({ where: { id: child.id } })).parentGeographicAreaId).toBe(area.id);
        await prisma.geographicArea.delete({ where: { id: child.id } });
        await prisma.geographicArea.delete({ where: { id: area.id } });
    });

    it('undoes all requests of a change group together', async () => {
        const { id: roleId } = await role();
        const group = 'form-save-1';
        const activity = (await call('post', '/activities', { name: `Grouped ${f.suffix}`, activityTypeId: f.activityTypeId, startDate: '2025-01-01T00:00:00.000Z' }, { group })).body.data;
        expect((await call('post', `/activities/${activity.id}/venues`, { venueId: f.venueA, effectiveFrom: null }, { group })).status).toBe(201);
        expect((await call('post', `/activities/${activity.id}/participants`, { participantId: f.pA, roleId }, { group })).status).toBe(201);
        expect((await latest()).label).toBe(`Created activity “Grouped ${f.suffix}”`);

        expect((await undo()).body.data.removedIds).toEqual([activity.id]);
        expect(await prisma.activity.count({ where: { id: activity.id } })).toBe(0);
        expect(await prisma.participant.count({ where: { id: f.pA } })).toBe(1);
    });

    it('undoes changes to participation, venues, homes and populations', async () => {
        const { id: roleId } = await role();
        await prisma.assignment.create({ data: { participantId: f.pA, activityId: f.actA, roleId } });
        const participants = [f.pA];
        const activities = [f.actA];
        const before = await state({ participants, activities });
        const steps: Array<[Parameters<typeof call>[0], string, object?]> = [
            ['post', `/activities/${f.actA}/participants`, { participantId: f.pNone, roleId, effectiveFrom: '2025-06-01T00:00:00.000Z' }],
            ['post', `/activities/${f.actA}/venues`, { venueId: f.venueA2, effectiveFrom: '2025-06-01T00:00:00.000Z' }],
            ['post', `/participants/${f.pA}/address-history`, { venueId: f.venueA2, effectiveFrom: '2025-06-01T00:00:00.000Z' }],
            ['post', `/participants/${f.pA}/populations`, { populationId: f.populationId }],
            ['delete', `/participants/${f.pA}/address-history/${before.participants[0].addressHistory[0].id}`],
            ['delete', `/activities/${f.actA}/venue-history/${before.activities[0].activityVenueHistory[0].id}`],
            ['put', `/activities/${f.actA}/participants/assignments/${before.activities[0].assignments[0].id}`, { participantId: f.pNone }],
            ['delete', `/activities/${f.actA}/participants/assignments/${before.activities[0].assignments[0].id}`],
        ];
        for (const [method, path, body] of steps) {
            const res = await call(method, path, body);
            expect([path, res.status < 300]).toEqual([path, true]);
            expect(await state({ participants, activities })).not.toEqual(before);
            expect([path, (await undo()).status]).toEqual([path, 200]);
            expect(await state({ participants, activities })).toEqual(before);
        }
    });

    it('undoes merges', async () => {
        const { id: roleId } = await role();
        const email = `merge-${Date.now()}@test.com`;
        const source = await prisma.participant.create({
            data: {
                name: `Source ${f.suffix}`,
                email,
                addressHistory: { create: [{ venueId: f.venueA }, { venueId: f.venueB, effectiveFrom: day('2025-05-01') }] },
                assignments: { create: { activityId: f.actB, roleId } },
                participantPopulations: { create: { populationId: f.populationId } },
            },
        });
        const child = await prisma.geographicArea.create({ data: { name: `Twin ${f.suffix}`, areaType: 'COMMUNITY', parentGeographicAreaId: f.cityA } });
        const twin = await prisma.geographicArea.create({ data: { name: `Twin ${f.suffix}`, areaType: 'COMMUNITY', parentGeographicAreaId: f.cityB } });
        const below = await prisma.geographicArea.create({ data: { name: `Below ${f.suffix}`, areaType: 'NEIGHBOURHOOD', parentGeographicAreaId: child.id } });
        const all = {
            participants: [source.id, f.pA, f.pB],
            activities: [f.actA, f.actB],
            venues: [f.venueA, f.venueA2, f.venueB],
            areas: [f.cityA, f.cityB, f.neighbourhoodA, child.id, twin.id, below.id],
        };
        const before = await state(all);

        const merges: Array<[string, string, string, object?]> = [
            ['participants', f.pNone, source.id],
            ['activities', f.actA, f.actB],
            ['venues', f.venueA, f.venueB],
            ['geographic-areas', f.cityB, f.cityA],
        ];
        for (const [path, destination, sourceId] of merges) {
            const reconciledFields = path === 'participants' ? { name: `Merged ${f.suffix}` } : undefined;
            const res = await call('post', `/${path}/${destination}/merge`, { sourceId, reconciledFields });
            expect([path, res.status, res.body.details]).toEqual([path, 200, undefined]);
            expect(await state(all)).not.toEqual(before);
            expect((await latest()).label).toMatch(/^Merged into /);
            const merged = await state(all);
            expect([path, (await undo()).status]).toEqual([path, 200]);
            expect(await state(all)).toEqual(before);
            expect([path, (await redo()).status]).toEqual([path, 200]);
            expect(await state(all)).toEqual(merged);
            expect([path, (await undo()).status]).toEqual([path, 200]);
            expect(await state(all)).toEqual(before);
        }
        await prisma.geographicArea.deleteMany({ where: { id: { in: [below.id, child.id, twin.id] } } });
    });

    it('undoes changes to configuration', async () => {
        const type = await prisma.activityType.findUniqueOrThrow({ where: { id: f.activityTypeId } });
        await call('put', `/activity-types/${type.id}`, { name: `Renamed ${f.suffix}` });
        expect((await undo()).status).toBe(200);
        expect((await prisma.activityType.findUniqueOrThrow({ where: { id: type.id } })).name).toBe(type.name);

        const created = (await call('post', '/roles', { name: `Temporary ${f.suffix}` })).body.data;
        await call('delete', `/roles/${created.id}`);
        expect((await undo()).status).toBe(200);
        expect(await prisma.role.count({ where: { id: created.id } })).toBe(1);
        await prisma.role.delete({ where: { id: created.id } });
    });

    it('clears the undo after a change that cannot be undone', async () => {
        await call('put', `/venues/${f.venueA}`, { address: 'Before account change' });
        await call('put', `/venues/${f.venueA}`, { address: 'Before account change' }, { token: f.editorToken });
        expect(await latest()).not.toBeNull();
        expect(await latest(f.editorToken)).not.toBeNull();
        // Changing another user's account also discards what that user could undo
        expect((await call('put', `/users/${f.editorId}`, { displayName: 'Editor' })).status).toBe(200);
        expect(await latest()).toBeNull();
        expect(await latest(f.editorToken)).toBeNull();
    });

    it('keeps the undo when the user changes how the app looks', async () => {
        await call('put', `/venues/${f.venueA}`, { address: 'Before theme change' });
        const before = await latest();
        const res = await call('put', '/users/me/preferences', { theme: 'DARK' });
        expect([res.status, res.body.data.theme]).toEqual([200, 'DARK']);
        expect(await latest()).toEqual(before);
        await call('put', '/users/me/preferences', { theme: 'SYSTEM' });
    });

    it('is refused to users who cannot edit', async () => {
        expect((await request(app).get('/api/v1/undo')).status).toBe(401);
    });

    it('covers every API route that changes data', () => {
        const readOnly = [
            /^\/auth\//, // sessions, not data
            /^\/oauth\//, // connected apps (sessions, not data), and the OAuth endpoints outside /api/v1
            /^\/mcp\/?$/, // the MCP endpoint: its tool calls are API requests, recorded as such
            /^\/users\/me\/preferences$/, // how the app looks, not data
            /^\/backups\//, // all data at once, which the backup taken before a restore brings back
            /^\/undo\/(redo)?$/,
            /^\/analytics\//,
            /^\/geographic-areas\/batch-(ancestors|details)$/,
            /^\/imports\/(parse|preview)$/,
        ];
        const uncovered: string[] = [];
        let covered = 0;
        for (const layer of (app._router as { stack: RouterLayer[] }).stack.filter((l) => l.name === 'router')) {
            const mount = layer.regexp.source
                .replace('\\/?(?=\\/|$)', '')
                .replace(/\(\?:\\?\/?\(\[\^\\?\/\]\+\?\)\)/g, '/some-id')
                .replace(/[\\^]/g, '')
                .replace(/\/\/+/g, '/')
                .replace('/api/v1', '');
            for (const { route } of (layer.handle.stack ?? []).filter((l): l is RouterLayer & { route: RouteInfo } => !!l.route)) {
                for (const method of Object.keys(route.methods).filter((m) => m !== 'get')) {
                    const path = `${mount}${route.path}`.replace(/:\w+/g, 'some-id');
                    if (findUndoRoute(method.toUpperCase(), path)) covered++;
                    else if (!readOnly.some((r) => r.test(path))) uncovered.push(`${method} ${path}`);
                }
            }
        }
        expect(uncovered).toEqual([]);
        expect(covered).toBeGreaterThan(50);
    });
});
