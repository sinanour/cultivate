import request from 'supertest';
import { createPrismaClient } from '../../utils/prisma.client';
import app from '../../index';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

const prisma = createPrismaClient();
const iso = (date: string) => `${date}T00:00:00.000Z`;

describe('Participant date of death', () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    let f: ScopeFixture;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'DateOfDeath');
    });

    afterAll(async () => {
        await prisma.participant.deleteMany({ where: { name: { contains: f.suffix }, id: { notIn: [f.pA, f.pB, f.pNone] } } });
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    beforeEach(() => prisma.participant.update({ where: { id: f.pA }, data: { dateOfBirth: day('1950-05-05'), dateOfDeath: null } }));

    const send = (method: 'get' | 'post' | 'put' | 'patch', path: string, body?: object) => {
        const req = request(app)[method](`/api/v1/${path}`).set('Authorization', `Bearer ${f.adminToken}`);
        return body ? req.send(body) : req;
    };
    const list = async (query: Record<string, string>) => {
        const res = await request(app)
            .get('/api/v1/participants')
            .query({ page: '1', limit: '100', 'filter[name]': f.suffix, ...query })
            .set('Authorization', `Bearer ${f.adminToken}`);
        expect(res.status).toBe(200);
        return res.body.data as Array<{ id: string; name: string; ageCohort: string }>;
    };

    it('is optional when creating and updating, and can be cleared', async () => {
        const created = await send('post', 'participants', { name: `New ${f.suffix}`, dateOfDeath: iso('2024-02-03') });
        expect(created.status).toBe(201);
        expect(created.body.data.dateOfDeath).toBe(iso('2024-02-03'));
        const path = `participants/${created.body.data.id}`;
        expect((await send('get', path)).body.data.ageCohort).toBe('Deceased');

        expect((await send('put', path, { notes: 'x' })).body.data.dateOfDeath).toBe(iso('2024-02-03'));
        expect((await send('put', path, { dateOfDeath: null })).body.data.dateOfDeath).toBeNull();
        expect((await send('get', path)).body.data.ageCohort).toBe('Unknown');
    });

    it.each(['dateOfBirth', 'dateOfDeath'])('rejects a future %s everywhere', async (field) => {
        const responses = await Promise.all([
            send('post', 'participants', { name: `Never ${f.suffix}`, [field]: iso(tomorrow) }),
            send('put', `participants/${f.pA}`, { [field]: iso(tomorrow) }),
            send('patch', 'participants/bulk', { ids: [f.pA], changes: { [field]: tomorrow } }),
        ]);
        expect(responses.map((r) => r.status)).toEqual([400, 400, 400]);
    });

    it('rejects a death before the birth, also when only one of them changes', async () => {
        const responses = await Promise.all([
            send('post', 'participants', { name: `Never ${f.suffix}`, dateOfBirth: iso('2000-01-02'), dateOfDeath: iso('2000-01-01') }),
            send('put', `participants/${f.pA}`, { dateOfDeath: iso('1950-05-04') }),
            send('patch', 'participants/bulk', { ids: [f.pA], changes: { dateOfDeath: '1950-05-04' } }),
        ]);
        for (const { status, body } of responses) {
            expect([status, body.message]).toEqual([400, 'Date of death cannot be before the date of birth']);
        }
        expect((await send('put', `participants/${f.pA}`, { dateOfBirth: null, dateOfDeath: iso('1950-05-04') })).status).toBe(200);
    });

    it('moves a participant to the Deceased cohort and back through bulk edits', async () => {
        const edit = async (changes: object) => (await send('patch', 'participants/bulk', { ids: [f.pA], changes })).body.data.items[0];
        expect(await edit({ dateOfDeath: today })).toMatchObject({ ageCohort: 'Deceased', dateOfDeath: iso(today) });
        expect(await edit({ dateOfDeath: null })).toMatchObject({ ageCohort: 'Adult', dateOfDeath: null });
    });

    it('filters and sorts the list by the Deceased cohort', async () => {
        await prisma.participant.update({ where: { id: f.pA }, data: { dateOfDeath: day('2020-01-01') } });
        await prisma.participant.update({ where: { id: f.pB }, data: { dateOfBirth: day('1960-01-01') } });

        expect((await list({ 'filter[ageCohorts]': 'Deceased' })).map((p) => p.id)).toEqual([f.pA]);
        expect((await list({ 'filter[ageCohorts]': 'Adult' })).map((p) => p.id)).toEqual([f.pB]);
        expect((await list({ 'filter[ageCohorts]': 'Adult,Deceased' })).map((p) => p.id)).toEqual([f.pA, f.pB]);
        for (const sortOrder of ['asc', 'desc']) {
            expect((await list({ sortBy: 'ageCohort', sortOrder })).at(-1)).toMatchObject({ id: f.pA, ageCohort: 'Deceased' });
        }
    });

    it('filters activities by the Deceased cohort, but never shows the homes of the deceased', async () => {
        const role = await prisma.role.findFirstOrThrow();
        await prisma.participant.update({ where: { id: f.pA }, data: { dateOfDeath: day('2020-01-01') } });
        await prisma.assignment.create({ data: { activityId: f.actA, participantId: f.pA, roleId: role.id } });
        await prisma.venue.update({ where: { id: f.venueA }, data: { latitude: 1, longitude: 1 } });

        const ids = async (path: string, ageCohorts: string, key: string) => {
            // The map and the list take the area differently
            const area = path.startsWith('map/') ? { 'filter[geographicAreaIds]': f.cityA } : { geographicAreaId: f.cityA };
            const res = await request(app)
                .get(`/api/v1/${path}`)
                .query({ page: '1', limit: '100', 'filter[ageCohorts]': ageCohorts, ...area })
                .set('Authorization', `Bearer ${f.adminToken}`);
            expect(res.status).toBe(200);
            return res.body.data.map((row: Record<string, string>) => row[key]);
        };
        for (const [path, key, id] of [
            ['activities', 'id', f.actA],
            ['map/activities', 'id', f.actA],
        ]) {
            expect(await ids(path, 'Deceased', key)).toEqual([id]);
            expect(await ids(path, 'Adult', key)).toEqual([]);
        }
        expect(await ids('map/participant-homes', 'Deceased', 'venueId')).toEqual([]);
    });

    it('leaves the deceased out of the homes on the map and the participants of a geographic area', async () => {
        await prisma.venue.update({ where: { id: f.venueA }, data: { latitude: 1, longitude: 1 } });
        const homes = async (query: Record<string, string> = {}) =>
            (
                await request(app)
                    .get('/api/v1/map/participant-homes')
                    .query({ 'filter[geographicAreaIds]': f.cityA, geographicAreaIds: f.cityA, ...query })
                    .set('Authorization', `Bearer ${f.adminToken}`)
            ).body.data.map((home: { participantCount: number }) => home.participantCount);
        const popup = async () => (await send('get', `map/participant-homes/${f.venueA}/popup`)).body.data.participantCount;
        const total = async () => (await send('get', `geographic-areas/${f.cityA}/statistics`)).body.data.totalParticipants;

        expect([await homes(), await popup(), await total()]).toEqual([[1], 1, 1]);
        await prisma.participant.update({ where: { id: f.pA }, data: { dateOfDeath: day('2020-01-01') } });
        expect([await homes(), await popup(), await total()]).toEqual([[], 0, 0]);
        // The map as of a date before the death
        expect(await homes({ startDate: iso('2019-01-01'), endDate: iso('2019-12-31') })).toEqual([1]);
    });

    it('is imported and exported', async () => {
        const run = async (dateOfDeath: string) => {
            const res = await send('post', 'imports/commit', {
                rowType: 'participants',
                headers: ['id', 'dateOfDeath'],
                rows: [[f.pA, dateOfDeath]],
                mapping: { 0: 'participant.id', 1: 'participant.dateOfDeath' },
                options: { dateOrder: 'MDY' },
            });
            return res.body.data.rows[0].errors;
        };
        expect(await run(tomorrow)).toEqual(['Date of death cannot be in the future']);
        expect(await run('1940-01-01')).toEqual(['Date of death cannot be before the date of birth']);
        expect(await run('2021-02-03')).toEqual([]);
        expect((await prisma.participant.findUniqueOrThrow({ where: { id: f.pA } })).dateOfDeath).toEqual(day('2021-02-03'));

        const csv = (await send('get', `participants/export?geographicAreaId=${f.cityA}`)).text.replace(/"/g, '').split('\n');
        expect(csv[0]).toContain('Date of birth,Date of death,Date of registration');
        expect(csv.find((line) => line.includes(f.pA))).toMatch(/,1950-05-05,2021-02-03,/);
    });
});
