import request from 'supertest';
import { createPrismaClient } from '../../utils/prisma.client';
import app from '../../index';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

const prisma = createPrismaClient();

/**
 * An address with no effectiveFrom is the oldest one known, so any dated address supersedes it.
 * Person A starts undated at venue A and moves to venue B, where person B has only an undated address.
 */
describe('an undated address is older than any dated one', () => {
    let f: ScopeFixture;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'UndatedAddress');
        await prisma.venue.update({ where: { id: f.venueA }, data: { latitude: 10, longitude: 10 } });
        await prisma.venue.update({ where: { id: f.venueB }, data: { latitude: 20, longitude: 20 } });
        await prisma.participantAddressHistory.create({ data: { participantId: f.pA, venueId: f.venueB, effectiveFrom: day('2025-03-01') } });
    });

    afterAll(async () => {
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    const get = async (path: string, query: Record<string, string> = {}) => {
        const res = await request(app).get(`/api/v1/${path}`).query(query).set('Authorization', `Bearer ${f.adminToken}`);
        expect(res.status).toBe(200);
        return res.body;
    };

    it("in a venue's list of residents", async () => {
        const residents = async (venueId: string) => (await get(`venues/${venueId}/participants`)).data.map((p: { id: string }) => p.id).sort();
        expect(await residents(f.venueA)).toEqual([]);
        expect(await residents(f.venueB)).toEqual([f.pA, f.pB].sort());
    });

    it('in the popup of a home on the map', async () => {
        const count = async (venueId: string) => (await get(`map/participant-homes/${venueId}/popup`)).data.participantCount;
        expect(await count(f.venueA)).toBe(0);
        expect(await count(f.venueB)).toBe(2);
    });

    it('in the homes on the map, even when the filter leaves out the newer address', async () => {
        const homes = async (query: Record<string, string>) =>
            (await get('map/participant-homes', query)).data.map((m: { venueId: string; participantCount: number }) => [m.venueId, m.participantCount]);
        expect(await homes({ geographicAreaIds: f.cityA })).toEqual([]);
        expect(await homes({ geographicAreaIds: f.cityB })).toEqual([[f.venueB, 2]]);

        const box = { minLat: '9', maxLat: '11', minLon: '9', maxLon: '11' };
        expect((await homes(box)).map(([venueId]: [string]) => venueId)).not.toContain(f.venueA);
    });

    it('in the homes on the map, even when the newer address has no coordinates', async () => {
        await prisma.venue.update({ where: { id: f.venueB }, data: { latitude: null, longitude: null } });
        try {
            const { data } = await get('map/participant-homes', { geographicAreaIds: `${f.cityA},${f.cityB}` });
            expect(data).toEqual([]);
        } finally {
            await prisma.venue.update({ where: { id: f.venueB }, data: { latitude: 20, longitude: 20 } });
        }
    });

    it("in a geographic area's statistics", async () => {
        const count = async (areaId: string) => (await get(`geographic-areas/${areaId}/statistics`)).data.totalParticipants;
        expect(await count(f.cityA)).toBe(0);
        expect(await count(f.cityB)).toBe(2);
    });
});
