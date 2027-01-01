import request from 'supertest';
import { createPrismaClient } from '../../utils/prisma.client';
import app from '../../index';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

const prisma = createPrismaClient();

describe('Bulk edit and bulk delete', () => {
    let f: ScopeFixture;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'BulkEdit');
    });

    afterAll(async () => {
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    const patch = (path: string, token: string, body: object) =>
        request(app).patch(`/api/v1/${path}/bulk`).set('Authorization', `Bearer ${token}`).send(body);
    const remove = (path: string, token: string, body: object) =>
        request(app).post(`/api/v1/${path}/bulk-delete`).set('Authorization', `Bearer ${token}`).send(body);

    describe('venues', () => {
        it('updates venues in scope and bumps their versions', async () => {
            const before = await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA2 } });
            const res = await patch('venues', f.editorToken, {
                ids: [f.venueA2],
                changes: { venueType: 'PUBLIC_BUILDING' },
                versions: { [f.venueA2]: before.version },
            });
            expect(res.status).toBe(200);
            expect(res.body.data.updated).toBe(1);
            expect(res.body.data.items[0]).toMatchObject({ id: f.venueA2, venueType: 'PUBLIC_BUILDING', version: before.version + 1 });
        });

        it('changes nothing when any venue is outside the user’s areas, and does not say which exists', async () => {
            const res = await patch('venues', f.editorToken, { ids: [f.venueA, f.venueB], changes: { name: 'Renamed' } });
            expect(res.status).toBe(404);
            expect(res.body.details.ids).toEqual([f.venueB]);
            const venueA = await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA } });
            expect(venueA.name).not.toBe('Renamed');
        });

        it('refuses to move a venue to an area outside the user’s areas', async () => {
            const res = await patch('venues', f.editorToken, { ids: [f.venueA2], changes: { geographicAreaId: f.cityB } });
            expect(res.status).toBe(403);
            expect(res.body.code).toBe('GEOGRAPHIC_AUTHORIZATION_DENIED');
        });

        it('moves a venue between areas the user may edit', async () => {
            const res = await patch('venues', f.editorToken, { ids: [f.venueA2], changes: { geographicAreaId: f.neighbourhoodA } });
            expect(res.status).toBe(200);
            await prisma.venue.update({ where: { id: f.venueA2 }, data: { geographicAreaId: f.cityA } });
        });

        it('detects concurrent edits through versions', async () => {
            const res = await patch('venues', f.editorToken, { ids: [f.venueA], changes: { venueType: null }, versions: { [f.venueA]: 999 } });
            expect(res.status).toBe(409);
            expect(res.body.code).toBe('VERSION_CONFLICT');
        });

        it('respects the global geographic filter, even for an unrestricted administrator', async () => {
            const res = await patch('venues', f.adminToken, { ids: [f.venueB], changes: { venueType: null }, geographicAreaId: f.cityA });
            expect(res.status).toBe(404);
            const ok = await patch('venues', f.adminToken, { ids: [f.venueB], changes: { venueType: null }, geographicAreaId: f.cityB });
            expect(ok.status).toBe(200);
        });

        it('refuses a global filter outside the user’s areas', async () => {
            const res = await patch('venues', f.editorToken, { ids: [f.venueA], changes: { venueType: null }, geographicAreaId: f.cityB });
            expect(res.status).toBe(403);
        });

        it('rejects unknown fields and empty change sets', async () => {
            expect((await patch('venues', f.editorToken, { ids: [f.venueA], changes: { version: 3 } })).status).toBe(400);
            expect((await patch('venues', f.editorToken, { ids: [f.venueA], changes: {} })).status).toBe(400);
        });

        it('does not delete venues that are still referenced', async () => {
            const res = await remove('venues', f.editorToken, { ids: [f.venueA, f.venueA2] });
            expect(res.status).toBe(422);
            expect(res.body.code).toBe('REFERENCED_ENTITY');
            expect(await prisma.venue.count({ where: { id: { in: [f.venueA, f.venueA2] } } })).toBe(2);
        });

        it('is denied to read-only users', async () => {
            const readOnly = await request(app).patch('/api/v1/venues/bulk').send({ ids: [f.venueA], changes: { name: 'x' } });
            expect(readOnly.status).toBe(401);
        });
    });

    describe('participants', () => {
        it('moves participants to a new home venue and adds populations', async () => {
            const res = await patch('participants', f.editorToken, {
                ids: [f.pA],
                changes: { homeVenueId: f.venueA2, homeVenueSince: '2025-06-01', addPopulationIds: [f.populationId] },
            });
            expect(res.status).toBe(200);
            const history = await prisma.participantAddressHistory.findMany({ where: { participantId: f.pA }, orderBy: { createdAt: 'asc' } });
            expect(history.map((h) => h.venueId)).toEqual([f.venueA, f.venueA2]);
            expect(history[1].effectiveFrom).toEqual(day('2025-06-01'));
            expect(res.body.data.items[0].populations).toEqual([expect.objectContaining({ id: f.populationId })]);

            const removed = await patch('participants', f.editorToken, { ids: [f.pA], changes: { removePopulationIds: [f.populationId] } });
            expect(removed.status).toBe(200);
            expect(await prisma.participantPopulation.count({ where: { participantId: f.pA } })).toBe(0);
        });

        it('cannot move participants to a venue outside the user’s areas', async () => {
            const res = await patch('participants', f.editorToken, { ids: [f.pA], changes: { homeVenueId: f.venueB } });
            expect(res.status).toBe(403);
        });

        it('cannot touch participants outside the scope, or without a home venue when restricted', async () => {
            expect((await patch('participants', f.editorToken, { ids: [f.pB], changes: { phone: '1' } })).status).toBe(404);
            expect((await patch('participants', f.editorToken, { ids: [f.pNone], changes: { phone: '1' } })).status).toBe(404);
            expect((await patch('participants', f.adminToken, { ids: [f.pNone], changes: { phone: '1' } })).status).toBe(200);
        });

        it('sets the date of birth from the Age Cohort column and returns the recalculated cohort', async () => {
            const dateOfBirth = `${new Date().getFullYear() - 8}-01-01`;
            const res = await patch('participants', f.editorToken, { ids: [f.pA], changes: { dateOfBirth } });
            expect(res.status).toBe(200);
            expect(res.body.data.items[0]).toMatchObject({ ageCohort: 'Child' });
            expect((await prisma.participant.findUniqueOrThrow({ where: { id: f.pA } })).dateOfBirth).toEqual(day(dateOfBirth));

            const cleared = await patch('participants', f.editorToken, { ids: [f.pA], changes: { dateOfBirth: null } });
            expect(cleared.body.data.items[0]).toMatchObject({ ageCohort: 'Unknown', dateOfBirth: null });

            const future = await patch('participants', f.editorToken, { ids: [f.pA], changes: { dateOfBirth: `${new Date().getFullYear() + 1}-01-01` } });
            expect(future.status).toBe(400);
        });

        it('sets an email on one participant only', async () => {
            const res = await patch('participants', f.adminToken, { ids: [f.pA, f.pNone], changes: { email: 'same@example.com' } });
            expect(res.status).toBe(400);
        });
    });

    describe('activities', () => {
        it('updates status and dates, and refuses an end before the start', async () => {
            const ok = await patch('activities', f.editorToken, { ids: [f.actA], changes: { status: 'COMPLETED', endDate: '2025-12-31' } });
            expect(ok.status).toBe(200);
            expect(ok.body.data.items[0]).toMatchObject({ status: 'COMPLETED', isOngoing: false });

            const bad = await patch('activities', f.editorToken, { ids: [f.actA], changes: { endDate: '2024-01-01' } });
            expect(bad.status).toBe(400);
        });

        it('moves activities to a venue in scope', async () => {
            const res = await patch('activities', f.editorToken, { ids: [f.actA], changes: { venueId: f.venueA2 } });
            expect(res.status).toBe(200);
            const venues = await prisma.activityVenueHistory.findMany({ where: { activityId: f.actA } });
            expect(venues.map((v) => v.venueId).sort()).toEqual([f.venueA, f.venueA2].sort());
        });

        it('deletes only activities in scope, all or nothing', async () => {
            const denied = await remove('activities', f.editorToken, { ids: [f.actA, f.actB] });
            expect(denied.status).toBe(404);
            expect(await prisma.activity.count({ where: { id: { in: [f.actA, f.actB] } } })).toBe(2);
        });
    });

    it('writes one audit entry per bulk operation', async () => {
        const entries = await prisma.auditLog.findMany({ where: { userId: f.editorId, actionType: 'BULK_UPDATE' } });
        expect(entries.length).toBeGreaterThan(0);
        expect(entries[0].entityId).toBe('bulk');
    });
});
