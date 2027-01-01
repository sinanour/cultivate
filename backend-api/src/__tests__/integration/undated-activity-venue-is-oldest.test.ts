import request from 'supertest';
import { createPrismaClient } from '../../utils/prisma.client';
import app from '../../index';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

const prisma = createPrismaClient();

/**
 * An activity's venue with no effectiveFrom is its initial one, so any dated venue supersedes it.
 * Activity A starts undated at venue A (city A) and moves to venue B (city B), where activity B has only an undated
 * venue. Person A takes part in activity A.
 */
describe("an activity's undated venue is older than any dated one", () => {
    let f: ScopeFixture;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'UndatedVenue');
        await prisma.venue.update({ where: { id: f.venueA }, data: { latitude: 10, longitude: 10 } });
        await prisma.venue.update({ where: { id: f.venueB }, data: { latitude: 20, longitude: 20 } });
        // Dated before the activity starts (2025-01-01): still newer than the undated venue.
        await prisma.activityVenueHistory.create({ data: { activityId: f.actA, venueId: f.venueB, effectiveFrom: day('2024-12-01') } });
        const role = await prisma.role.findFirstOrThrow();
        await prisma.assignment.create({ data: { activityId: f.actA, participantId: f.pA, roleId: role.id } });
    });

    afterAll(async () => {
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    const call = async (method: 'get' | 'post', path: string, query: object = {}, token = f.adminToken) => {
        const res = await request(app)[method](`/api/v1/${path}`).query(query).set('Authorization', `Bearer ${token}`);
        expect({ status: res.status, error: res.body.message }).toEqual({ status: 200, error: undefined });
        return res.body.data;
    };
    const period = { startDate: '2025-01-01T00:00:00.000Z', endDate: '2025-03-31T00:00:00.000Z' };

    it('in the venue history of the activity', async () => {
        const history = await call('get', `activities/${f.actA}/venues`);
        expect(history.map((h: { venueId: string }) => h.venueId)).toEqual([f.venueB, f.venueA]);
    });

    it('when checking access to the popup of an activity on the map', async () => {
        // The editor may only see city A, which the activity has left.
        const res = await request(app).get(`/api/v1/map/activities/${f.actA}/popup`).set('Authorization', `Bearer ${f.editorToken}`);
        expect(res.status).toBe(404);
        expect((await call('get', `map/activities/${f.actA}/popup`)).id).toBe(f.actA);
    });

    it('in the activities on the map, even when the newer venue is filtered out or has no coordinates', async () => {
        const ids = async (areas: string) => (await call('get', 'map/activities', { geographicAreaIds: areas })).map((m: { id: string }) => m.id).sort();
        expect(await ids(f.cityA)).toEqual([]);
        expect(await ids(f.cityB)).toEqual([f.actA, f.actB].sort());

        await prisma.venue.update({ where: { id: f.venueB }, data: { latitude: null, longitude: null } });
        try {
            expect(await ids(`${f.cityA},${f.cityB}`)).toEqual([]);
        } finally {
            await prisma.venue.update({ where: { id: f.venueB }, data: { latitude: 20, longitude: 20 } });
        }
    });

    it("in a geographic area's statistics", async () => {
        expect(await call('get', `geographic-areas/${f.cityA}/statistics`)).toMatchObject({ totalActivities: 0, activeActivities: 0 });
        expect(await call('get', `geographic-areas/${f.cityB}/statistics`)).toMatchObject({ totalActivities: 2, activeActivities: 2 });
    });

    it('in engagement metrics and their geographic breakdown', async () => {
        const metrics = (query: object) => call('get', 'analytics/engagement', { ...period, ...query });
        expect((await metrics({ geographicAreaIds: f.cityA })).activitiesAtEnd).toBe(0);
        expect((await metrics({ venueIds: f.venueA })).activitiesAtEnd).toBe(0);
        const cityB = await metrics({ geographicAreaIds: f.cityB });
        expect(cityB.activitiesAtEnd).toBe(2);
        expect(cityB.geographicBreakdown).toEqual([expect.objectContaining({ geographicAreaId: f.cityB, activityCount: 2 })]);

        const both = await metrics({ geographicAreaIds: `${f.cityA},${f.cityB}` });
        expect(both.activitiesAtEnd).toBe(2);
        for (const area of both.geographicBreakdown) expect(area.activityCount).toBe(0); // it covers city A only
    });

    it('in engagement metrics grouped by venue', async () => {
        const venues = async (areaId: string) => {
            const { groupedResults } = await call('get', 'analytics/engagement', { ...period, geographicAreaIds: areaId, groupBy: 'venue' });
            return (groupedResults ?? []).map((g: { dimensions: { venueId: string }; metrics: { activitiesAtEnd: number } }) => [g.dimensions.venueId, g.metrics.activitiesAtEnd]);
        };
        expect(await venues(f.cityA)).toEqual([]);
        expect(await venues(f.cityB)).toEqual([[f.venueB, 2]]);
    });

    it('in growth over time', async () => {
        const most = async (areaId: string) => {
            const { timeSeries } = await call('get', 'analytics/growth', { ...period, period: 'MONTH', geographicAreaIds: areaId });
            return Math.max(0, ...timeSeries.map((p: { uniqueActivities: number }) => p.uniqueActivities));
        };
        expect(await most(f.cityA)).toBe(0);
        expect(await most(f.cityB)).toBe(2);
    });

    it('in the activity lifecycle', async () => {
        const started = async (areaId: string) => {
            const rows = await call('get', 'analytics/activity-lifecycle', { ...period, groupBy: 'type', geographicAreaIds: areaId });
            return rows.reduce((sum: number, r: { started: number }) => sum + r.started, 0);
        };
        expect(await started(f.cityA)).toBe(0);
        expect(await started(f.cityB)).toBe(2);
    });

    it('in the distribution of roles', async () => {
        const roles = async (filters: object) => JSON.stringify(await call('post', 'analytics/role-distribution', { ...period, ...filters }));
        const empty = await roles({ venueIds: f.venueA2 });
        expect(await roles({ venueIds: f.venueA })).toBe(empty);
        expect(await roles({ geographicAreaIds: f.cityA })).toBe(empty);
        expect(await roles({ venueIds: f.venueB })).not.toBe(empty);
    });
});
