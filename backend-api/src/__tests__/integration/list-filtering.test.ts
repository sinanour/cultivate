import request from 'supertest';
import { createPrismaClient } from '../../utils/prisma.client';
import app from '../../index';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

const prisma = createPrismaClient();

/**
 * Every record is named "<letter> <s>", and the lists are filtered by <s>, so results read as letters.
 *
 *   venue   address           area           type                participant  email   phone  cohort   populations  activity  type        start       end         status
 *   apple   12 Main St, North  Ash (city A)  PRIVATE_RESIDENCE   a            @x.org  555-1  Adult    arts         a         circle      2024-03-01  2024-04-01  COMPLETED
 *   Mango   5 High_Road        Ash (city A)  -                   B            -       -      Child    music        B         Devotional  2024-02-01  -           ACTIVE
 *   Zebra   9 Main Ave         Oak (city B)  PUBLIC_BUILDING     c            @y.org  ''     Unknown  arts, music  c         circle      2024-04-01  2024-05-01  PLANNED
 *   (none)                                                       D            @x.org  555-2  Unknown  -            D         Devotional  2024-01-01  2024-06-01  CANCELLED
 *
 * Participants live at, and activities take place at, the venue of the same row.
 */
describe('filtering the lists by any column', () => {
    let f: ScopeFixture;
    let s: string;
    let editorToken: string;
    const types: string[] = [];
    const populations: string[] = [];
    const areas: string[] = [];

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'Filtering');
        s = `List ${f.suffix}`;

        areas.push((await prisma.geographicArea.create({ data: { name: `Ash ${s}`, areaType: 'NEIGHBOURHOOD', parentGeographicAreaId: f.cityA } })).id);
        areas.push((await prisma.geographicArea.create({ data: { name: `Oak ${s}`, areaType: 'NEIGHBOURHOOD', parentGeographicAreaId: f.cityB } })).id);
        const venue = async (name: string, address: string, area: number, venueType?: 'PUBLIC_BUILDING' | 'PRIVATE_RESIDENCE') =>
            (await prisma.venue.create({ data: { name: `${name} ${s}`, address: `${address} ${s}`, geographicAreaId: areas[area], venueType } })).id;
        const apple = await venue('apple', '12 Main St, North', 0, 'PRIVATE_RESIDENCE');
        const mango = await venue('Mango', '5 High_Road', 0);
        const zebra = await venue('Zebra', '9 Main Ave', 1, 'PUBLIC_BUILDING');

        for (const name of ['arts', 'music']) populations.push((await prisma.population.create({ data: { name: `${name} ${s}` } })).id);
        const category = await prisma.activityCategory.findFirstOrThrow();
        for (const name of ['circle', 'Devotional']) {
            types.push((await prisma.activityType.create({ data: { name: `${name} ${s}`, activityCategoryId: category.id } })).id);
        }

        const tag = f.suffix.replace(/ /g, '');
        const people = [
            { name: 'a', email: `a-${tag}@x.org`, phone: '555-1', dateOfBirth: day('1980-01-01'), groups: [0], home: apple },
            { name: 'B', email: null, phone: null, dateOfBirth: day('2020-01-01'), groups: [1], home: mango },
            { name: 'c', email: `c-${tag}@y.org`, phone: '', dateOfBirth: null, groups: [0, 1], home: zebra },
            { name: 'D', email: `d-${tag}@x.org`, phone: '555-2', dateOfBirth: null, groups: [], home: null },
        ];
        for (const { name, groups, home, ...data } of people) {
            await prisma.participant.create({
                data: {
                    ...data,
                    name: `${name} ${s}`,
                    participantPopulations: { create: groups.map((i) => ({ populationId: populations[i] })) },
                    addressHistory: { create: home ? [{ venueId: home }] : [] },
                },
            });
        }

        const activities = [
            { name: 'a', startDate: day('2024-03-01'), endDate: day('2024-04-01'), status: 'COMPLETED' as const, type: 0, at: apple, updatedAt: new Date('2024-07-03T12:00:00Z') },
            { name: 'B', startDate: day('2024-02-01'), endDate: null, status: 'ACTIVE' as const, type: 1, at: mango, updatedAt: new Date('2024-07-01T12:00:00Z') },
            { name: 'c', startDate: day('2024-04-01'), endDate: day('2024-05-01'), status: 'PLANNED' as const, type: 0, at: zebra, updatedAt: new Date('2024-07-04T12:00:00Z') },
            { name: 'D', startDate: day('2024-01-01'), endDate: day('2024-06-01'), status: 'CANCELLED' as const, type: 1, at: null, updatedAt: new Date('2024-07-02T12:00:00Z') },
        ];
        for (const { name, type, at, ...data } of activities) {
            await prisma.activity.create({
                data: {
                    ...data,
                    name: `${name} ${s}`,
                    activityTypeId: types[type],
                    activityVenueHistory: { create: at ? [{ venueId: at }] : [] },
                },
            });
        }

        // Tokens hold the areas the user could see at login, so the fixture's does not cover the areas created here.
        const { email } = await prisma.user.findUniqueOrThrow({ where: { id: f.editorId } });
        editorToken = (await request(app).post('/api/v1/auth/login').send({ email, password: 'secret-123' })).body.data.accessToken;
    });

    afterAll(async () => {
        await prisma.participantPopulation.deleteMany({ where: { populationId: { in: populations } } });
        await prisma.activityVenueHistory.deleteMany({ where: { activity: { name: { contains: s } } } });
        await prisma.participantAddressHistory.deleteMany({ where: { participant: { name: { contains: s } } } });
        await prisma.activity.deleteMany({ where: { name: { contains: s } } });
        await prisma.participant.deleteMany({ where: { name: { contains: s } } });
        await prisma.activityType.deleteMany({ where: { id: { in: types } } });
        await prisma.population.deleteMany({ where: { id: { in: populations } } });
        await prisma.venue.deleteMany({ where: { name: { contains: s } } });
        await prisma.geographicArea.deleteMany({ where: { id: { in: areas } } });
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    type Query = Record<string, string | string[]>;
    const get = (path: string, query: Query, token = f.adminToken) =>
        request(app)
            .get(`/api/v1/${path}`)
            .query({ page: '1', limit: '100', ...query })
            .set('Authorization', `Bearer ${token}`);
    /** The rows of a list that meet the filters, by letter. */
    const rows = async (path: string, query: Query, token?: string) => {
        const res = await get(path, { 'filter[name][contains]': s, sortBy: 'name', ...query }, token);
        expect(res.status).toBe(200);
        return res.body.data.map((row: { name: string }) => row.name.split(' ')[0]).join(' ');
    };

    const cases: Record<string, Array<[filter: Query, expected: string]>> = {
        venues: [
            [{ 'filter[name][startsWith]': 'ma' }, 'Mango'],
            [{ 'filter[name][ne]': `APPLE <s>` }, 'Mango Zebra'],
            [{ 'filter[name][notStartsWith]': ['apple', 'zebra'] }, 'Mango'],
            [{ 'filter[address][contains]': 'main' }, 'apple Zebra'],
            [{ 'filter[address][notContains]': 'main' }, 'Mango'],
            // Wildcards are taken literally
            [{ 'filter[address][contains]': '_' }, 'Mango'],
            [{ 'filter[address][contains]': '%' }, ''],
            [{ 'filter[address][contains]': ', North' }, 'apple'],
            [{ 'filter[geographicArea][contains]': 'ash' }, 'apple Mango'],
            [{ 'filter[venueType][eq]': 'PUBLIC_BUILDING' }, 'Zebra'],
            [{ 'filter[venueType][eq]': ['PUBLIC_BUILDING', 'PRIVATE_RESIDENCE'] }, 'apple Zebra'],
            [{ 'filter[venueType][ne]': 'PUBLIC_BUILDING' }, 'apple Mango'],
            [{ 'filter[venueType][blank]': 'true' }, 'Mango'],
            [{ 'filter[venueType][blank]': 'false' }, 'apple Zebra'],
        ],
        participants: [
            [{ 'filter[email][contains]': '@x.' }, 'a D'],
            [{ 'filter[email][notContains]': '@x.' }, 'B c'],
            [{ 'filter[email][blank]': 'true' }, 'B'],
            [{ 'filter[phone][startsWith]': '555' }, 'a D'],
            [{ 'filter[phone][blank]': 'true' }, 'B c'],
            [{ 'filter[ageCohort][eq]': 'Unknown' }, 'c D'],
            [{ 'filter[ageCohort][eq]': ['Child', 'Adult'] }, 'a B'],
            [{ 'filter[ageCohort][ne]': 'Unknown' }, 'a B'],
            [{ 'filter[populations][eq]': `ARTS <s>` }, 'a c'],
            [{ 'filter[populations][ne]': `arts <s>` }, 'B D'],
            [{ 'filter[populations][contains]': 'mus' }, 'B c'],
            [{ 'filter[populations][blank]': 'true' }, 'D'],
            [{ 'filter[populations][blank]': 'false' }, 'a B c'],
            [{ 'filter[venueName][eq]': `apple <s>` }, 'a'],
            [{ 'filter[venueName][ne]': `apple <s>` }, 'B c D'],
            [{ 'filter[venueName][blank]': 'true' }, 'D'],
            [{ 'filter[venueAddress][contains]': 'main' }, 'a c'],
            [{ 'filter[venueAddress][notContains]': 'main' }, 'B D'],
            [{ 'filter[venueGeographicArea][startsWith]': 'oak' }, 'c'],
            [{ 'filter[venueType][eq]': 'PUBLIC_BUILDING' }, 'c'],
            [{ 'filter[venueType][blank]': 'true' }, 'B D'],
            // Columns, and operators on a column, must all hold
            [{ 'filter[venueAddress][contains]': 'main', 'filter[populations][eq]': `music <s>` }, 'c'],
            [{ 'filter[email][contains]': '.org', 'filter[email][notContains]': '@y' }, 'a D'],
        ],
        activities: [
            [{ 'filter[type][eq]': `circle <s>` }, 'a c'],
            [{ 'filter[type][ne]': `circle <s>` }, 'B D'],
            [{ 'filter[startDate][eq]': '2024-03-01' }, 'a'],
            [{ 'filter[startDate][lt]': '2024-03-01' }, 'B D'],
            [{ 'filter[startDate][lte]': '2024-03-01' }, 'a B D'],
            [{ 'filter[startDate][gt]': '2024-03-01' }, 'c'],
            [{ 'filter[startDate][gte]': '2024-02-01', 'filter[startDate][lte]': '2024-03-01' }, 'a B'],
            [{ 'filter[endDate][blank]': 'true' }, 'B'],
            [{ 'filter[endDate][gt]': '2024-04-15' }, 'c D'],
            [{ 'filter[endDate][ne]': '2024-04-01' }, 'B c D'],
            [{ 'filter[status][eq]': ['ACTIVE', 'PLANNED'] }, 'B c'],
            [{ 'filter[status][ne]': 'CANCELLED' }, 'a B c'],
            // A day takes in the whole of it; a timestamp is compared as it is
            [{ 'filter[updatedAt][lte]': '2024-07-02' }, 'B D'],
            [{ 'filter[updatedAt][eq]': '2024-07-03' }, 'a'],
            [{ 'filter[updatedAt][gte]': '2024-07-03T12:00:00.000Z' }, 'a c'],
            [{ 'filter[venueName][contains]': 'zeb' }, 'c'],
            [{ 'filter[venueAddress][notContains]': 'high' }, 'a c D'],
            [{ 'filter[venueGeographicArea][eq]': `ash <s>` }, 'a B'],
            [{ 'filter[venueType][blank]': 'true' }, 'B D'],
        ],
    };

    for (const [path, filters] of Object.entries(cases)) {
        it.each(filters)(`filters ${path} by %j`, async (filter, expected) => {
            // The suffix of the names is only known once the records exist
            const withSuffix = (value: string) => value.replace('<s>', s);
            const query = Object.fromEntries(
                Object.entries(filter).map(([key, value]) => [key, Array.isArray(value) ? value.map(withSuffix) : withSuffix(value)])
            );
            expect(await rows(path, query)).toBe(expected);
        });
    }

    it('keeps the older filters working alongside', async () => {
        const res = await get('activities', { 'filter[name]': s, 'filter[status][eq]': 'ACTIVE' });
        expect(res.body.data.map((row: { name: string }) => row.name)).toEqual([`B ${s}`]);
        expect(await rows('participants', { 'filter[populationIds]': populations[1], 'filter[email][blank]': 'false' })).toBe('c');
    });

    it('filters activities by type ID, one or several', async () => {
        expect(await rows('activities', { 'filter[activityTypeIds]': types[0] })).toBe('a c');
        expect(await rows('activities', { 'filter[activityTypeIds]': types.join(',') })).toBe('a B c D');
    });

    it('filters activities by the window they are active in, alongside their start dates', async () => {
        // Active at some time in March 2024: a, B (ongoing) and D, of which B and D started before March
        expect(await rows('activities', { 'filter[activeFrom]': '2024-03-01', 'filter[activeUntil]': '2024-03-31' })).toBe('a B D');
        expect(await rows('activities', {
            'filter[activeFrom]': '2024-03-01', 'filter[activeUntil]': '2024-03-31', 'filter[startDate][lt]': '2024-03-01',
        })).toBe('B D');
    });

    it('lists activities filtered by their last update most recently updated first', async () => {
        const res = await get('activities', { 'filter[name][contains]': s, 'filter[updatedAt][gte]': '2024-07-01' });
        expect(res.body.data.map((row: { name: string }) => row.name.split(' ')[0]).join(' ')).toBe('c a D B');
    });

    it('limits rows to the geographic scope of the user', async () => {
        expect(await rows('participants', { 'filter[venueAddress][contains]': 'main' }, editorToken)).toBe('a');
    });

    it.each([
        ['activities', { 'filter[activityTypeId]': '52c924ed-cf43-4327-ba57-b6350e00c2a0' }, 'Filters: name, status, activityTypeIds'],
        ['activities', { 'filter[type]': 'circle' }, 'needs an operator'],
        ['venues', { 'filter[location][eq]': '1' }, 'not a column'],
        ['venues', { 'filter[name][gt]': 'a' }, 'operators must be among'],
        ['activities', { 'filter[status][contains]': 'ACT' }, 'operators must be among'],
        ['activities', { 'filter[status][eq]': 'Active' }, 'values must be among'],
        ['activities', { 'filter[startDate][lt]': 'yesterday' }, 'must be a date'],
        ['activities', { 'filter[startDate][lt]': '2024-02-30' }, 'must be a date'],
        ['participants', { 'filter[name][blank]': 'true' }, 'operators must be among'],
        ['participants', { 'filter[email][blank]': 'yes' }, 'must be true or false'],
        ['participants', { 'filter[email][contains]': ' ' }, 'must not be empty'],
    ])('rejects invalid filters of %s: %j', async (path, filter, message) => {
        const res = await get(path, filter);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_ERROR');
        expect(res.body.details.errors.join(' ')).toContain(message);
    });

    describe('suggesting values to filter by', () => {
        const values = async (path: string, column: string, query: Record<string, string> = {}, token = f.adminToken) => {
            const res = await request(app)
                .get(`/api/v1/${path}/filter-values`)
                .query({ column, search: s, ...query })
                .set('Authorization', `Bearer ${token}`);
            expect(res.status).toBe(200);
            return (res.body.data as string[]).map((value) => value.replace(` ${s}`, ''));
        };

        it('lists the distinct values of a column alphabetically', async () => {
            expect(await values('venues', 'geographicArea')).toEqual(['Ash', 'Oak']);
            expect(await values('participants', 'venueName')).toEqual(['apple', 'Mango', 'Zebra']);
            expect(await values('participants', 'populations')).toEqual(['arts', 'music']);
            expect(await values('activities', 'type')).toEqual(['circle', 'Devotional']);
            expect(await values('activities', 'venueAddress')).toEqual(['12 Main St, North', '5 High_Road', '9 Main Ave']);
        });

        it('matches the search text anywhere, and limits the values', async () => {
            expect(await values('venues', 'address', { search: `main st, north ${s}` })).toEqual(['12 Main St, North']);
            expect(await values('venues', 'name', { limit: '2' })).toEqual(['apple', 'Mango']);
        });

        it('lists the values of enumerated columns', async () => {
            const res = await request(app).get('/api/v1/activities/filter-values?column=status').set('Authorization', `Bearer ${f.adminToken}`);
            expect(res.body.data).toEqual(['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED']);
        });

        it('only suggests values of rows in the geographic scope of the user', async () => {
            expect(await values('participants', 'venueName', {}, editorToken)).toEqual(['apple', 'Mango']);
            expect(await values('venues', 'geographicArea', {}, editorToken)).toEqual(['Ash']);
            expect(await values('activities', 'name', { geographicAreaId: f.cityB })).toEqual(['c']);
        });

        it('rejects columns without values to suggest', async () => {
            for (const column of ['startDate', 'location', 'id']) {
                const res = await request(app).get(`/api/v1/activities/filter-values?column=${column}`).set('Authorization', `Bearer ${f.adminToken}`);
                expect(res.status).toBe(400);
            }
        });

        it('refuses areas outside the scope of the user', async () => {
            const res = await request(app)
                .get('/api/v1/participants/filter-values')
                .query({ column: 'name', geographicAreaId: f.cityB })
                .set('Authorization', `Bearer ${editorToken}`);
            expect(res.status).toBe(403);
        });
    });
});
