import request from 'supertest';
import { createPrismaClient } from '../../utils/prisma.client';
import app from '../../index';
import { ACTIVITY_SORT, PARTICIPANT_SORT, VENUE_SORT } from '../../utils/list-sort';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

const prisma = createPrismaClient();

/**
 * Every record is named "<letter> <suffix>", and the lists are filtered by the suffix, so results read as letters.
 *
 *   venue      address   area     located  type               participant (lives there)      activity (takes place there)
 *   apple      3rd       Ash      yes      PRIVATE_RESIDENCE   a (moved here from Zebra)      a (moved here from Zebra)
 *   Mango      1st       elm      no       -                   B                              B
 *   Zebra      2nd       Oak      yes      PUBLIC_BUILDING     c                              c
 *   (none)                                                     D                              D
 */
describe('sorting the lists', () => {
    let f: ScopeFixture;
    let editorToken: string;
    const types: string[] = [];
    const populations: string[] = [];
    const areas: string[] = [];

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'Sorting');
        const s = `List ${f.suffix}`;

        for (const name of ['Ash', 'elm', 'Oak']) {
            areas.push((await prisma.geographicArea.create({
                data: { name: `${name} ${s}`, areaType: 'NEIGHBOURHOOD', parentGeographicAreaId: name === 'Oak' ? f.cityB : f.cityA },
            })).id);
        }
        const venue = async (name: string, address: string, area: number, located: boolean, venueType?: 'PUBLIC_BUILDING' | 'PRIVATE_RESIDENCE') =>
            (await prisma.venue.create({
                data: {
                    name: `${name} ${s}`, address: `${address} ${s}`, geographicAreaId: areas[area], venueType,
                    ...(located ? { latitude: 10 + area, longitude: 20 } : {}),
                },
            })).id;
        const apple = await venue('apple', '3rd', 0, true, 'PRIVATE_RESIDENCE');
        const mango = await venue('Mango', '1st', 1, false);
        const zebra = await venue('Zebra', '2nd', 2, true, 'PUBLIC_BUILDING');

        for (const name of ['arts', 'Music', 'zoology']) populations.push((await prisma.population.create({ data: { name: `${name} ${s}` } })).id);
        const category = await prisma.activityCategory.findFirstOrThrow();
        for (const name of ['circle', 'Devotional']) {
            types.push((await prisma.activityType.create({ data: { name: `${name} ${s}`, activityCategoryId: category.id } })).id);
        }

        const people = [
            { name: 'a', email: 'm', phone: '2', dateOfBirth: day('1980-01-01'), populations: [2, 0], home: apple },
            { name: 'B', email: 'K', phone: null, dateOfBirth: day('2020-01-01'), populations: [1], home: mango },
            { name: 'c', email: null, phone: '1', dateOfBirth: null, populations: [0], home: zebra },
            { name: 'D', email: 'z', phone: '3', dateOfBirth: day('2000-01-01'), populations: [], home: null },
        ];
        for (const { name, email, populations: groups, home, ...data } of people) {
            await prisma.participant.create({
                data: {
                    ...data,
                    name: `${name} ${s}`,
                    email: email && `${email}-${f.suffix.replace(/ /g, '')}@x.org`,
                    participantPopulations: { create: groups.map((i) => ({ populationId: populations[i] })) },
                    addressHistory: {
                        create: [
                            ...(home ? [{ venueId: home, effectiveFrom: home === apple ? day('2025-01-01') : null }] : []),
                            ...(home === apple ? [{ venueId: zebra, effectiveFrom: null }, { venueId: mango, effectiveFrom: day('2024-01-01') }] : []),
                        ],
                    },
                },
            });
        }

        const activities = [
            { name: 'a', startDate: day('2024-03-01'), endDate: day('2024-04-01'), status: 'COMPLETED' as const, type: 1, at: apple, updatedAt: day('2024-07-03') },
            { name: 'B', startDate: day('2024-02-01'), endDate: null, status: 'ACTIVE' as const, type: 0, at: mango, updatedAt: day('2024-07-01') },
            { name: 'c', startDate: day('2024-04-01'), endDate: day('2024-05-01'), status: 'PLANNED' as const, type: 1, at: zebra, updatedAt: day('2024-07-04') },
            { name: 'D', startDate: day('2024-01-01'), endDate: day('2024-06-01'), status: 'CANCELLED' as const, type: 0, at: null, updatedAt: day('2024-07-02') },
        ];
        for (const { name, type, at, ...data } of activities) {
            await prisma.activity.create({
                data: {
                    ...data,
                    name: `${name} ${s}`,
                    activityTypeId: types[type],
                    activityVenueHistory: {
                        create: [
                            ...(at ? [{ venueId: at, effectiveFrom: at === apple ? day('2025-01-01') : null }] : []),
                            ...(at === apple ? [{ venueId: zebra, effectiveFrom: null }] : []),
                        ],
                    },
                },
            });
        }

        // Tokens hold the areas the user could see at login, so the fixture's does not cover the areas created here.
        const { email } = await prisma.user.findUniqueOrThrow({ where: { id: f.editorId } });
        editorToken = (await request(app).post('/api/v1/auth/login').send({ email, password: 'secret-123' })).body.data.accessToken;
    });

    afterAll(async () => {
        await prisma.participantPopulation.deleteMany({ where: { populationId: { in: populations } } });
        await prisma.activityVenueHistory.deleteMany({ where: { activity: { name: { contains: f.suffix } } } });
        await prisma.participantAddressHistory.deleteMany({ where: { participant: { name: { contains: f.suffix } } } });
        await prisma.activity.deleteMany({ where: { name: { contains: f.suffix } } });
        await prisma.activityType.deleteMany({ where: { id: { in: types } } });
        await prisma.population.deleteMany({ where: { id: { in: populations } } });
        await prisma.venue.deleteMany({ where: { name: { contains: f.suffix } } });
        await prisma.geographicArea.deleteMany({ where: { id: { in: areas } } });
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    const get = (path: string, query: Record<string, string>, token = f.adminToken) =>
        request(app).get(`/api/v1/${path}`).query({ page: '1', limit: '100', ...query }).set('Authorization', `Bearer ${token}`);
    const names = async (path: string, query: Record<string, string>, token?: string) => {
        const res = await get(path, { 'filter[name]': `List ${f.suffix}`, ...query }, token);
        expect(res.body).toMatchObject({ success: true });
        return res.body.data.map((row: { name: string }) => row.name.split(' ')[0]).join(' ');
    };

    const cases: Record<string, Array<[column: string, ascending: string, descending: string]>> = {
        venues: [
            ['name', 'apple Mango Zebra', 'Zebra Mango apple'],
            ['address', 'Mango Zebra apple', 'apple Zebra Mango'],
            ['location', 'apple Zebra Mango', 'Mango Zebra apple'],
            ['geographicArea', 'apple Mango Zebra', 'Zebra Mango apple'],
            ['venueType', 'Zebra apple Mango', 'apple Zebra Mango'],
        ],
        participants: [
            ['name', 'a B c D', 'D c B a'],
            ['ageCohort', 'B D a c', 'a D B c'],
            ['populations', 'c a B D', 'B a c D'],
            ['email', 'B a D c', 'D a B c'],
            ['phone', 'c a D B', 'D a c B'],
            ['venueName', 'a B c D', 'c B a D'],
            ['venueAddress', 'B c a D', 'a c B D'],
            ['venueLocation', 'a c B D', 'B a c D'],
            ['venueGeographicArea', 'a B c D', 'c B a D'],
            ['venueType', 'c a B D', 'a c B D'],
        ],
        activities: [
            ['name', 'a B c D', 'D c B a'],
            ['type', 'B D c a', 'c a B D'],
            ['startDate', 'D B a c', 'c a B D'],
            ['endDate', 'a c D B', 'B D c a'],
            ['status', 'c B a D', 'D a B c'],
            ['updatedAt', 'B D a c', 'c a D B'],
            ['venueName', 'a B c D', 'c B a D'],
            ['venueAddress', 'B c a D', 'a c B D'],
            ['venueLocation', 'c a B D', 'B c a D'],
            ['venueGeographicArea', 'a B c D', 'c B a D'],
            ['venueType', 'c a B D', 'a c B D'],
        ],
    };

    it('tests every sortable column', () => {
        const tested = (path: string) => cases[path].map(([column]) => column);
        expect(tested('venues')).toEqual(Object.keys(VENUE_SORT.columns));
        expect(tested('participants')).toEqual(Object.keys(PARTICIPANT_SORT.columns));
        expect(tested('activities')).toEqual(Object.keys(ACTIVITY_SORT.columns));
    });

    for (const [path, columns] of Object.entries(cases)) {
        it.each(columns)(`sorts ${path} by %s`, async (sortBy, ascending, descending) => {
            expect(await names(path, { sortBy })).toBe(ascending);
            expect(await names(path, { sortBy, sortOrder: 'desc' })).toBe(descending);
        });
    }

    it('keeps the default orders', async () => {
        expect(await names('venues', {})).toBe('apple Mango Zebra');
        expect(await names('participants', {})).toBe('a B c D');
        expect(await names('activities', {})).toBe('c a B D');
    });

    it.each([['venues', 'geographicArea'], ['participants', 'venueName'], ['activities', 'venueName'], ['activities', 'type']])(
        'pages through %s by %s without gaps or repeats',
        async (path, sortBy) => {
            const all = await names(path, { sortBy });
            const pages: string[] = [];
            for (let page = 1; page <= all.split(' ').length; page++) pages.push(await names(path, { sortBy, limit: '1', page: String(page) }));
            expect(pages.join(' ')).toBe(all);
        }
    );

    it('pages through rows that are equal in the sorted column', async () => {
        const tied = `Tied ${f.suffix}`;
        await prisma.participant.createMany({ data: Array.from({ length: 25 }, () => ({ name: tied })) });
        for (const sortBy of ['name', 'phone', 'venueName', 'populations']) {
            const ids: string[] = [];
            for (let page = 1; page <= 5; page++) {
                const res = await get('participants', { 'filter[name]': tied, sortBy, limit: '5', page: String(page) });
                expect(res.body.pagination).toMatchObject({ total: 25, totalPages: 5 });
                ids.push(...res.body.data.map((row: { id: string }) => row.id));
            }
            expect(new Set(ids).size).toBe(25);
        }
    });

    it('sorts within the geographic scope and other filters', async () => {
        // The editor may only see city A, where apple and Mango are.
        expect(await names('venues', { sortBy: 'name', sortOrder: 'desc' }, editorToken)).toBe('Mango apple');
        expect(await names('participants', { sortBy: 'venueAddress' }, editorToken)).toBe('B a');
        expect(await names('activities', { sortBy: 'venueAddress' }, editorToken)).toBe('B a');
        expect(await names('participants', { sortBy: 'venueName', sortOrder: 'desc', 'filter[populationIds]': populations[0] })).toBe('c a');
        const res = await get('participants', { 'filter[name]': `List ${f.suffix}`, sortBy: 'venueName', limit: '1' }, editorToken);
        expect(res.body.pagination).toMatchObject({ total: 2, totalPages: 2 });
    });

    it('sorts a selection of fields that leaves out the sorted one', async () => {
        expect(await names('participants', { sortBy: 'venueName', sortOrder: 'desc', fields: 'name' })).toBe('c B a D');
    });

    it('does not let an area filter widen the areas a user is confined to', async () => {
        const res = await get('venues', { 'filter[geographicAreaId]': areas[2] }, editorToken);
        expect(res.status).toBe(200);
        expect(res.body.data).toEqual([]);
    });

    it.each([
        { sortBy: 'notes' }, { sortBy: 'constructor' }, { sortBy: '' }, { sortBy: 'name', sortOrder: 'up' }, { sortOrder: 'desc' },
    ])('rejects %j', async (query) => {
        for (const path of Object.keys(cases)) {
            const res = await get(path, query as Record<string, string>);
            expect(res.status).toBe(400);
            expect(res.body.code).toBe('VALIDATION_ERROR');
        }
    });
});
