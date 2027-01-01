import request from 'supertest';
import { createPrismaClient } from '../../utils/prisma.client';
import app from '../../index';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

// These tests make more requests than one user may in a minute
jest.mock('express-rate-limit', () => {
    const unlimited = () => (_req: unknown, _res: unknown, next: () => void) => next();
    return { ...jest.requireActual('express-rate-limit'), __esModule: true, default: unlimited, rateLimit: unlimited };
});

const prisma = createPrismaClient();

describe('Moving everyone at a venue to another venue', () => {
    let f: ScopeFixture;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'VenueMove');
    });

    afterAll(async () => {
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    beforeEach(async () => {
        await prisma.undoRecord.deleteMany({ where: { userId: { in: [f.editorId, f.adminId] } } });
    });

    /**
     * A house and a new house in city A, with:
     *   pStays (since the beginning), pRecent (since 2025-06-01): both live there now
     *   pLeft: lived there, moved to the old house of the fixture since
     *   pDied: lived there, died 2025-03-01
     *   aOngoing, aPlanned: held there now; aLater: starts there 2026-01-01; aEnded ended 2025-03-01; aCancelled was cancelled
     */
    async function household(label: string) {
        const venue = (name: string) =>
            prisma.venue.create({ data: { name: `${label} ${name} ${f.suffix}`, address: `${label} ${name} Road ${f.suffix}`, geographicAreaId: f.cityA } });
        const house = await venue('House');
        const newHouse = await venue('New House');

        const person = async (name: string, history: Array<[string, Date | null]>, data: { dateOfDeath?: Date } = {}) => {
            const p = await prisma.participant.create({ data: { name: `${label} ${name} ${f.suffix}`, ...data } });
            for (const [venueId, effectiveFrom] of history) {
                await prisma.participantAddressHistory.create({ data: { participantId: p.id, venueId, effectiveFrom } });
            }
            return p.id;
        };
        const pStays = await person('Stays', [[house.id, null]]);
        const pRecent = await person('Recent', [[f.venueA, null], [house.id, day('2025-06-01')]]);
        const pLeft = await person('Left', [[house.id, null], [f.venueA2, day('2025-02-01')]]);
        const pDied = await person('Died', [[house.id, null]], { dateOfDeath: day('2025-03-01') });

        const activity = async (name: string, data: { status?: 'ACTIVE' | 'PLANNED' | 'COMPLETED' | 'CANCELLED'; endDate?: Date } = {}) => {
            const a = await prisma.activity.create({
                data: { name: `${label} ${name} ${f.suffix}`, activityTypeId: f.activityTypeId, startDate: day('2024-01-01'), status: 'ACTIVE', ...data },
            });
            await prisma.activityVenueHistory.create({ data: { activityId: a.id, venueId: house.id, effectiveFrom: day('2024-01-01') } });
            return a.id;
        };
        const aOngoing = await activity('Ongoing');
        const aPlanned = await activity('Planned', { status: 'PLANNED', endDate: day('2026-12-31') });
        const aLater = await prisma.activity.create({
            data: { name: `${label} Later ${f.suffix}`, activityTypeId: f.activityTypeId, startDate: day('2026-01-01'), status: 'PLANNED' },
        });
        await prisma.activityVenueHistory.create({ data: { activityId: aLater.id, venueId: house.id, effectiveFrom: null } });
        const aEnded = await activity('Ended', { status: 'COMPLETED', endDate: day('2025-03-01') });
        const aCancelled = await activity('Cancelled', { status: 'CANCELLED' });

        return { house: house.id, newHouse: newHouse.id, pStays, pRecent, pLeft, pDied, aOngoing, aPlanned, aLater: aLater.id, aEnded, aCancelled };
    }

    const preview = (venueId: string, effectiveFrom: string, token = f.editorToken) =>
        request(app).get(`/api/v1/venues/${venueId}/move-preview`).query({ effectiveFrom }).set('Authorization', `Bearer ${token}`);
    const move = (venueId: string, body: object, token = f.editorToken) =>
        request(app).post(`/api/v1/venues/${venueId}/move`).set('Authorization', `Bearer ${token}`).send(body);
    const ids = (list: Array<{ id: string }>) => list.map((o) => o.id).sort();
    const addresses = (participantId: string) =>
        prisma.participantAddressHistory.findMany({ where: { participantId }, orderBy: { createdAt: 'asc' }, select: { venueId: true, effectiveFrom: true } });
    const venues = (activityId: string) =>
        prisma.activityVenueHistory.findMany({ where: { activityId }, orderBy: { createdAt: 'asc' }, select: { venueId: true, effectiveFrom: true } });

    it('previews who would move, and who would stay', async () => {
        const h = await household('Preview');
        const res = await preview(h.house, '2025-09-01');
        expect(res.status).toBe(200);
        const plan = res.body.data;
        expect(plan.effectiveFrom).toBe('2025-09-01');
        expect(ids(plan.participants)).toEqual([h.pStays, h.pRecent].sort());
        expect(ids(plan.activities)).toEqual([h.aOngoing, h.aPlanned, h.aLater].sort());
        expect(plan.activities.find((a: { id: string }) => a.id === h.aLater)).toMatchObject({ status: 'PLANNED', startDate: '2026-01-01', endDate: null });
        expect(ids(plan.staying.participants)).toEqual([h.pDied]);
        expect(ids(plan.staying.activities)).toEqual([h.aEnded, h.aCancelled].sort());
        expect(plan.participants.find((p: { id: string }) => p.id === h.pRecent).since).toBe('2025-06-01');
        // pRecent came latest
        expect(plan.earliestEffectiveFrom).toBe('2025-06-02');
    });

    it('moves those who are there on the date, keeping their earlier history', async () => {
        const h = await household('Move');
        const res = await move(h.house, { destinationVenueId: h.newHouse, effectiveFrom: '2025-09-01' });
        expect(res.status).toBe(200);
        expect(ids(res.body.data.moved.participants)).toEqual([h.pStays, h.pRecent].sort());
        expect(ids(res.body.data.moved.activities)).toEqual([h.aOngoing, h.aPlanned, h.aLater].sort());

        expect(await addresses(h.pStays)).toEqual([
            { venueId: h.house, effectiveFrom: null },
            { venueId: h.newHouse, effectiveFrom: day('2025-09-01') },
        ]);
        expect(await addresses(h.pRecent)).toEqual([
            { venueId: f.venueA, effectiveFrom: null },
            { venueId: h.house, effectiveFrom: day('2025-06-01') },
            { venueId: h.newHouse, effectiveFrom: day('2025-09-01') },
        ]);
        expect(await venues(h.aOngoing)).toEqual([
            { venueId: h.house, effectiveFrom: day('2024-01-01') },
            { venueId: h.newHouse, effectiveFrom: day('2025-09-01') },
        ]);
        expect((await venues(h.aPlanned)).map((v) => v.venueId)).toEqual([h.house, h.newHouse]);

        // Untouched: those who left before, died, or whose activity ended or was cancelled
        for (const p of [h.pLeft, h.pDied]) expect((await addresses(p)).some((a) => a.venueId === h.newHouse)).toBe(false);
        for (const a of [h.aEnded, h.aCancelled]) expect(await venues(a)).toHaveLength(1);

        // The venue's page now lists no residents, the new one lists both
        const residents = await request(app).get(`/api/v1/venues/${h.newHouse}/participants`).set('Authorization', `Bearer ${f.editorToken}`);
        expect(ids(residents.body.data)).toEqual([h.pStays, h.pRecent].sort());
        const left = await request(app).get(`/api/v1/venues/${h.house}/participants`).set('Authorization', `Bearer ${f.editorToken}`);
        expect(ids(left.body.data)).toEqual([h.pDied]);
    });

    it('moves nobody twice: a second move finds no one left', async () => {
        const h = await household('Twice');
        await move(h.house, { destinationVenueId: h.newHouse, effectiveFrom: '2025-09-01' });
        const again = await move(h.house, { destinationVenueId: h.newHouse, effectiveFrom: '2025-10-01' });
        expect(again.status).toBe(200);
        expect(again.body.data.moved.participants).toEqual([]);
        expect(again.body.data.moved.activities).toEqual([]);
    });

    it('refuses a date on or before someone moved in, and moves nobody', async () => {
        const h = await household('Early');
        const res = await move(h.house, { destinationVenueId: h.newHouse, effectiveFrom: '2025-06-01' });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_ERROR');
        expect(res.body.details).toMatchObject({ earliestEffectiveFrom: '2025-06-02', ids: [h.pRecent] });
        expect(res.body.message).toContain('2025-06-02');
        expect(await prisma.participantAddressHistory.count({ where: { venueId: h.newHouse } })).toBe(0);
        expect(await prisma.activityVenueHistory.count({ where: { venueId: h.newHouse } })).toBe(0);
    });

    it('checks the venues', async () => {
        const h = await household('Checks');
        const body = { destinationVenueId: h.newHouse, effectiveFrom: '2025-09-01' };

        const same = await move(h.house, { ...body, destinationVenueId: h.house });
        expect(same.status).toBe(400);

        // The editor may only act in city A
        const outsideDestination = await move(h.house, { ...body, destinationVenueId: f.venueB });
        expect(outsideDestination.status).toBe(403);
        const outsideSource = await move(f.venueB, body);
        expect(outsideSource.status).toBe(403);
        expect((await preview(f.venueB, '2025-09-01')).status).toBe(403);

        const missing = await move(h.house, { ...body, destinationVenueId: '00000000-0000-4000-8000-000000000000' });
        expect(missing.status).toBe(400);
        expect((await move('00000000-0000-4000-8000-000000000000', body)).status).toBe(404);

        expect((await move(h.house, { ...body, effectiveFrom: '2025-13-40' })).status).toBe(400);
        expect((await move(h.house, { destinationVenueId: h.newHouse })).status).toBe(400);
        expect((await preview(h.house, 'soon')).status).toBe(400);
        expect((await request(app).post(`/api/v1/venues/${h.house}/move`).send(body)).status).toBe(401);

        // An administrator may move across areas
        const admin = await move(f.venueB, { destinationVenueId: h.newHouse, effectiveFrom: '2025-09-01' }, f.adminToken);
        expect(admin.status).toBe(200);
        expect(ids(admin.body.data.moved.participants)).toEqual([f.pB]);
        expect(ids(admin.body.data.moved.activities)).toEqual([f.actB]);
        await prisma.participantAddressHistory.deleteMany({ where: { participantId: f.pB, venueId: h.newHouse } });
        await prisma.activityVenueHistory.deleteMany({ where: { activityId: f.actB, venueId: h.newHouse } });

        expect(await prisma.participantAddressHistory.count({ where: { venueId: h.newHouse } })).toBe(0);
    });

    it('can be undone and redone', async () => {
        const h = await household('Undo');
        const res = await move(h.house, { destinationVenueId: h.newHouse, effectiveFrom: '2025-09-01' });
        expect(res.status).toBe(200);
        const auth = { Authorization: `Bearer ${f.editorToken}` };

        const latest = (await request(app).get('/api/v1/undo').set(auth)).body.data;
        expect(latest.label).toBe(`Moved everyone out of venue “Undo House ${f.suffix}”`);

        const undone = await request(app).post('/api/v1/undo').set(auth).send({ id: latest.id });
        expect(undone.status).toBe(200);
        expect(await prisma.participantAddressHistory.count({ where: { venueId: h.newHouse } })).toBe(0);
        expect(await prisma.activityVenueHistory.count({ where: { venueId: h.newHouse } })).toBe(0);
        expect(await addresses(h.pRecent)).toHaveLength(2);

        const next = (await request(app).get('/api/v1/undo').set(auth)).body.data;
        const redone = await request(app).post('/api/v1/undo/redo').set(auth).send({ id: next.id });
        expect(redone.status).toBe(200);
        expect(await prisma.participantAddressHistory.count({ where: { venueId: h.newHouse } })).toBe(2);
        expect(await prisma.activityVenueHistory.count({ where: { venueId: h.newHouse } })).toBe(3);
    });

    it('completes or cancels the activities chosen, and moves only the participants chosen', async () => {
        const h = await household('Choose');
        const res = await move(h.house, {
            destinationVenueId: h.newHouse,
            effectiveFrom: '2025-09-01',
            activities: [
                { id: h.aOngoing, action: 'complete' },
                { id: h.aPlanned, action: 'cancel' },
                { id: h.aLater, action: 'move' },
            ],
            participantIds: [h.pRecent],
        });
        expect(res.status).toBe(200);
        const data = res.body.data;
        expect(ids(data.moved.activities)).toEqual([h.aLater]);
        expect(ids(data.moved.participants)).toEqual([h.pRecent]);
        expect(ids(data.completed)).toEqual([h.aOngoing]);
        expect(ids(data.cancelled)).toEqual([h.aPlanned]);

        const completed = await prisma.activity.findUniqueOrThrow({ where: { id: h.aOngoing } });
        expect(completed).toMatchObject({ status: 'COMPLETED', endDate: day('2025-09-01'), version: 2 });
        const cancelled = await prisma.activity.findUniqueOrThrow({ where: { id: h.aPlanned } });
        // A cancelled activity that had started keeps its start date; its planned end date gives way to the move date
        expect(cancelled).toMatchObject({ status: 'CANCELLED', startDate: day('2024-01-01'), endDate: day('2025-09-01'), version: 2 });
        // Ended activities stay where they were held
        expect(await venues(h.aOngoing)).toHaveLength(1);
        expect(await venues(h.aPlanned)).toHaveLength(1);
        expect((await venues(h.aLater)).map((v) => v.venueId)).toEqual([h.house, h.newHouse]);
        // pStays was left out, so still lives at the house
        expect(await addresses(h.pStays)).toEqual([{ venueId: h.house, effectiveFrom: null }]);
        expect((await addresses(h.pRecent)).at(-1)).toEqual({ venueId: h.newHouse, effectiveFrom: day('2025-09-01') });
    });

    it('cancels an activity that has not started by starting and ending it on the date, and refuses to complete it', async () => {
        const h = await household('NotStarted');
        const refused = await move(h.house, {
            destinationVenueId: h.newHouse,
            effectiveFrom: '2025-09-01',
            activities: [{ id: h.aLater, action: 'complete' }],
            participantIds: [],
        });
        expect(refused.status).toBe(400);
        expect(refused.body.details.ids).toEqual([h.aLater]);
        expect(refused.body.message).toContain('Cancel it instead');

        const res = await move(h.house, {
            destinationVenueId: h.newHouse,
            effectiveFrom: '2025-09-01',
            activities: [{ id: h.aLater, action: 'cancel' }],
            participantIds: [],
        });
        expect(res.status).toBe(200);
        expect(await prisma.activity.findUniqueOrThrow({ where: { id: h.aLater } })).toMatchObject({
            status: 'CANCELLED',
            startDate: day('2025-09-01'),
            endDate: day('2025-09-01'),
            version: 2,
        });
        // Nothing else moved
        expect(await prisma.participantAddressHistory.count({ where: { venueId: h.newHouse } })).toBe(0);
        expect(await prisma.activityVenueHistory.count({ where: { venueId: h.newHouse } })).toBe(0);

        // Undo puts its original dates back
        const auth = { Authorization: `Bearer ${f.editorToken}` };
        const latest = (await request(app).get('/api/v1/undo').set(auth)).body.data;
        expect((await request(app).post('/api/v1/undo').set(auth).send({ id: latest.id })).status).toBe(200);
        expect(await prisma.activity.findUniqueOrThrow({ where: { id: h.aLater } })).toMatchObject({
            status: 'PLANNED',
            startDate: day('2026-01-01'),
            endDate: null,
        });
    });

    it('checks the date only against those who move', async () => {
        const h = await household('DateOfMovers');
        // pRecent came on 2025-06-01; leaving them behind allows an earlier date
        const res = await move(h.house, {
            destinationVenueId: h.newHouse,
            effectiveFrom: '2025-05-01',
            participantIds: [h.pStays],
        });
        expect(res.status).toBe(200);
        expect(ids(res.body.data.moved.participants)).toEqual([h.pStays]);
    });

    it('changes nothing when a chosen record is no longer at the venue', async () => {
        const h = await household('Stale');
        const res = await move(h.house, {
            destinationVenueId: h.newHouse,
            effectiveFrom: '2025-09-01',
            activities: [{ id: h.aOngoing, action: 'complete' }, { id: h.aEnded, action: 'move' }],
            participantIds: [h.pStays, h.pLeft],
        });
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('CONFLICT');
        expect(await prisma.activity.findUniqueOrThrow({ where: { id: h.aOngoing } })).toMatchObject({ status: 'ACTIVE', endDate: null });
        expect(await prisma.participantAddressHistory.count({ where: { venueId: h.newHouse } })).toBe(0);
        expect((await move(h.house, { destinationVenueId: h.newHouse, effectiveFrom: '2025-09-01', activities: [{ id: h.aOngoing, action: 'pause' }] })).status).toBe(400);
    });

    it('undoes completing and cancelling activities along with the move', async () => {
        const h = await household('UndoChoices');
        const res = await move(h.house, {
            destinationVenueId: h.newHouse,
            effectiveFrom: '2025-09-01',
            activities: [{ id: h.aOngoing, action: 'complete' }, { id: h.aPlanned, action: 'cancel' }, { id: h.aLater, action: 'move' }],
        });
        expect(res.status).toBe(200);
        const auth = { Authorization: `Bearer ${f.editorToken}` };
        const latest = (await request(app).get('/api/v1/undo').set(auth)).body.data;
        expect((await request(app).post('/api/v1/undo').set(auth).send({ id: latest.id })).status).toBe(200);

        expect(await prisma.activity.findUniqueOrThrow({ where: { id: h.aOngoing } })).toMatchObject({ status: 'ACTIVE', endDate: null });
        expect(await prisma.activity.findUniqueOrThrow({ where: { id: h.aPlanned } })).toMatchObject({ status: 'PLANNED', endDate: day('2026-12-31') });
        expect(await prisma.activityVenueHistory.count({ where: { venueId: h.newHouse } })).toBe(0);
        expect(await prisma.participantAddressHistory.count({ where: { venueId: h.newHouse } })).toBe(0);
    });
});
