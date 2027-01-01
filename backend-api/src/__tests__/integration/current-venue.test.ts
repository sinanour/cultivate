import request from 'supertest';
import { createPrismaClient } from '../../utils/prisma.client';
import app from '../../index';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

const prisma = createPrismaClient();

/** A row of the participant or activity list, with the fields these tests read. */
interface ListRow {
    id: string;
    currentVenue: { id: string } | null;
}

/** The rows of a list by ID. Asking for a row that is not there fails the test. */
class Rows extends Map<string, ListRow> {
    get(id: string): ListRow {
        const row = super.get(id);
        if (!row) throw new Error(`The list has no row ${id}`);
        return row;
    }
}

describe('currentVenue in the participant and activity lists', () => {
    let f: ScopeFixture;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'CurrentVenue');
    });

    afterAll(async () => {
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    const list = async (path: string, token: string, query: Record<string, string> = {}) => {
        const res = await request(app).get(`/api/v1/${path}`).query({ page: '1', limit: '100', ...query }).set('Authorization', `Bearer ${token}`);
        expect(res.status).toBe(200);
        return new Rows(res.body.data.map((row: ListRow) => [row.id, row]));
    };
    const named = () => ({ 'filter[name]': f.suffix });

    it('includes the venue with its area, and null when there is none', async () => {
        const participants = await list('participants', f.adminToken, named());
        expect(participants.get(f.pA).currentVenue).toMatchObject({
            id: f.venueA,
            version: expect.any(Number),
            geographicArea: { id: f.neighbourhoodA },
        });
        expect(participants.get(f.pNone).currentVenue).toBeNull();

        const activities = await list('activities', f.adminToken, named());
        expect(activities.get(f.actA).currentVenue).toMatchObject({ id: f.venueA, geographicArea: { id: f.neighbourhoodA } });
    });

    it('includes it with and without a geographic filter or other filters', async () => {
        for (const query of [{ geographicAreaId: f.cityA }, { geographicAreaId: f.cityA, ...named() }]) {
            expect((await list('participants', f.editorToken, query)).get(f.pA).currentVenue?.id).toBe(f.venueA);
            expect((await list('activities', f.editorToken, query)).get(f.actA).currentVenue?.id).toBe(f.venueA);
        }
        for (const row of (await list('activities', f.adminToken)).values()) expect(row).toHaveProperty('currentVenue');
    });

    it('picks the latest dated record over the initial undated one', async () => {
        await prisma.participantAddressHistory.create({ data: { participantId: f.pA, venueId: f.venueA2, effectiveFrom: day('2025-03-01') } });
        await prisma.activityVenueHistory.create({ data: { activityId: f.actA, venueId: f.venueA2, effectiveFrom: day('2025-03-01') } });
        expect((await list('participants', f.adminToken, named())).get(f.pA).currentVenue?.id).toBe(f.venueA2);
        expect((await list('activities', f.adminToken, named())).get(f.actA).currentVenue?.id).toBe(f.venueA2);
    });

    it('filters by the area of the current venue, not of earlier ones', async () => {
        // Person and activity A start undated in city A and move to city B.
        await prisma.participantAddressHistory.create({ data: { participantId: f.pA, venueId: f.venueB, effectiveFrom: day('2025-06-01') } });
        await prisma.activityVenueHistory.create({ data: { activityId: f.actA, venueId: f.venueB, effectiveFrom: day('2025-06-01') } });

        // With and without other filters, which take different paths.
        for (const extra of [{}, named()]) {
            for (const [path, id, other] of [['participants', f.pA, f.pB], ['activities', f.actA, f.actB]]) {
                const inA = await list(path, f.adminToken, { geographicAreaId: f.cityA, ...extra });
                expect([...inA.keys()]).toEqual([]);
                const inB = await list(path, f.adminToken, { geographicAreaId: f.cityB, ...extra });
                expect([...inB.keys()].sort()).toEqual([id, other].sort());
                expect([...inB.values()].every((row) => row.currentVenue?.id === f.venueB)).toBe(true);
                // The editor may only see city A.
                expect((await list(path, f.editorToken, extra)).has(id)).toBe(false);
            }
        }
    });

    it('pages through area-filtered activities with a correct total', async () => {
        const get = (page: string) =>
            request(app).get('/api/v1/activities').query({ page, limit: '1', geographicAreaId: f.cityB, ...named() }).set('Authorization', `Bearer ${f.adminToken}`);
        const [first, second] = [await get('1'), await get('2')];
        expect(first.body.pagination).toMatchObject({ total: 2, totalPages: 2 });
        expect([first.body.data[0].id, second.body.data[0].id].sort()).toEqual([f.actA, f.actB].sort());
    });

    it('returns the new venue when a bulk edit moves a participant', async () => {
        const res = await request(app)
            .patch('/api/v1/participants/bulk')
            .set('Authorization', `Bearer ${f.adminToken}`)
            .send({ ids: [f.pNone], changes: { homeVenueId: f.venueB } });
        expect(res.status).toBe(200);
        expect(res.body.data.items[0].currentVenue?.id).toBe(f.venueB);
    });

    describe('correcting the current venue', () => {
        const patch = (path: string, token: string, ids: string[], changes: object) =>
            request(app).patch(`/api/v1/${path}/bulk`).set('Authorization', `Bearer ${token}`).send({ ids, changes });

        it('replaces only the venue of the current history record', async () => {
            const res = await patch('activities', f.adminToken, [f.actA], { currentVenueId: f.venueA });
            expect(res.status).toBe(200);
            expect(res.body.data.items[0].currentVenue).toMatchObject({ id: f.venueA, geographicArea: { id: f.neighbourhoodA } });
            const history = await prisma.activityVenueHistory.findMany({ where: { activityId: f.actA }, orderBy: { createdAt: 'asc' } });
            expect(history.map((h) => [h.venueId, h.effectiveFrom])).toEqual([
                [f.venueA, null],
                [f.venueA2, day('2025-03-01')],
                [f.venueA, day('2025-06-01')],
            ]);
        });

        it('adds an undated record when there is no history', async () => {
            const person = await prisma.participant.create({ data: { name: `New ${f.suffix}` } });
            const res = await patch('participants', f.adminToken, [person.id], { currentHomeVenueId: f.venueA });
            expect(res.body.data.items[0].currentVenue?.id).toBe(f.venueA);
            const history = await prisma.participantAddressHistory.findMany({ where: { participantId: person.id } });
            expect(history).toEqual([expect.objectContaining({ venueId: f.venueA, effectiveFrom: null })]);
        });

        it('refuses venues outside the user’s areas, and moving at the same time', async () => {
            expect((await patch('activities', f.editorToken, [f.actA], { currentVenueId: f.venueB })).status).toBe(403);
            expect((await patch('activities', f.adminToken, [f.actA], { currentVenueId: f.venueA, venueId: f.venueB })).status).toBe(400);
        });
    });
});
