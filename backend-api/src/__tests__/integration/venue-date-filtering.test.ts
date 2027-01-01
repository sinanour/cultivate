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

type Query = Record<string, string | string[]>;
type ActivityData = { start: string; end?: string; status?: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED' };
/** When a history record applies from: a day, a moment, or null for since the beginning. */
type Since = string | null;

describe('Filtering venues by when they were in use', () => {
    let f: ScopeFixture;
    let count = 0;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'VenueDates');
    });

    afterAll(async () => {
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    const at = (since: Since) => (since === null ? null : since.includes('T') ? new Date(since) : day(since));

    const venue = async (label = 'Place', geographicAreaId = f.cityA) =>
        (await prisma.venue.create({ data: { name: `${label} ${++count} ${f.suffix}`, address: `${label} Road ${f.suffix}`, geographicAreaId } })).id;

    const activity = (history: Array<[string, Since]>, { start, end, status = 'ACTIVE' }: ActivityData) =>
        prisma.activity.create({
            data: {
                name: `Activity ${++count} ${f.suffix}`,
                activityTypeId: f.activityTypeId,
                startDate: day(start),
                endDate: end ? day(end) : null,
                status,
                activityVenueHistory: { create: history.map(([venueId, since]) => ({ venueId, effectiveFrom: at(since) })) },
            },
        });

    const person = (history: Array<[string, Since]>, dateOfDeath?: string) =>
        prisma.participant.create({
            data: {
                name: `Person ${++count} ${f.suffix}`,
                dateOfDeath: dateOfDeath ? day(dateOfDeath) : null,
                addressHistory: { create: history.map(([venueId, since]) => ({ venueId, effectiveFrom: at(since) })) },
            },
        });

    const list = (query: Query, token = f.adminToken) =>
        request(app).get('/api/v1/venues').query(query).set('Authorization', `Bearer ${token}`);

    const period = (from?: string, until?: string): Query => ({
        ...(from ? { 'filter[activeFrom]': from } : {}),
        ...(until ? { 'filter[activeUntil]': until } : {}),
    });

    /** The IDs of the listed venues, of those made by this test file. */
    const listed = async (query: Query, token?: string): Promise<string[]> => {
        const res = await list({ limit: '100', 'filter[name][contains]': f.suffix, ...query }, token);
        expect(res.status).toBe(200);
        expect(res.body.pagination.total).toBe(res.body.data.length);
        return res.body.data.map((v: { id: string }) => v.id);
    };

    /** Whether a venue is listed for each of some periods, `from..until`, either of which may be left out. */
    const inUse = async (venueId: string, periods: Record<string, boolean>) => {
        const actual: Record<string, boolean> = {};
        for (const p of Object.keys(periods)) {
            const [from, until] = p.split('..');
            actual[p] = (await listed(period(from, until))).includes(venueId);
        }
        expect(actual).toEqual(periods);
    };

    describe('by activity', () => {
        it('lists the venue from the start to the end of an activity, both included', async () => {
            const v = await venue();
            await activity([[v, null]], { start: '2025-03-10', end: '2025-05-20', status: 'COMPLETED' });
            await inUse(v, {
                '2025-03-01..2025-03-09': false,
                '2025-03-01..2025-03-10': true,
                '2025-04-01..2025-04-01': true,
                '2025-01-01..2025-12-31': true,
                '2025-05-20..2025-06-30': true,
                '2025-05-21..2025-06-30': false,
            });
        });

        it('leaves a side of the period open that is not given', async () => {
            const v = await venue();
            await activity([[v, null]], { start: '2025-03-10', end: '2025-05-20' });
            await inUse(v, { '2025-05-20..': true, '2025-05-21..': false, '..2025-03-10': true, '..2025-03-09': false });
        });

        it.each(['ACTIVE', 'PLANNED'] as const)('counts an %s activity without an end date as ongoing once it has started', async (status) => {
            const v = await venue();
            await activity([[v, null]], { start: '2025-03-10', status });
            await inUse(v, { '2025-03-09..2025-03-09': false, '2025-03-10..2025-03-10': true, '2040-01-01..2040-01-01': true });
        });

        it.each(['COMPLETED', 'CANCELLED'] as const)('does not count a %s activity without an end date as ongoing', async (status) => {
            const v = await venue();
            await activity([[v, null]], { start: '2025-03-10', status });
            await inUse(v, { '2025-03-01..2025-03-31': true, '2025-03-11..2025-03-31': false, '2025-03-11..': false });
        });

        it('keeps the earlier stays of an activity that is over without an end date', async () => {
            const [first, last] = [await venue('First'), await venue('Last')];
            await activity([[first, null], [last, '2025-06-01']], { start: '2025-03-10', status: 'COMPLETED' });
            await inUse(first, { '2025-05-31..2025-05-31': true, '2025-06-01..2025-06-01': false });
            await inUse(last, { '2025-06-01..2025-06-01': true, '2025-06-02..2025-06-02': false });
        });

        it('trusts an end date in the future, as when a completion takes effect later', async () => {
            const v = await venue();
            await activity([[v, null]], { start: '2025-03-10', end: '2040-05-20', status: 'COMPLETED' });
            await inUse(v, { '2040-05-20..2040-05-20': true, '2040-05-21..2040-05-21': false });
        });

        it('follows an activity from venue to venue, and is at the new one on the day of the move', async () => {
            const [a, b, c] = [await venue('A'), await venue('B'), await venue('C')];
            await activity([[c, '2025-08-01'], [a, null], [b, '2025-05-01']], { start: '2025-03-01', end: '2025-10-31' });
            await inUse(a, { '2025-04-30..2025-04-30': true, '2025-05-01..2025-12-31': false, '2025-04-01..2025-09-01': true });
            await inUse(b, { '2025-04-30..2025-04-30': false, '2025-05-01..2025-05-01': true, '2025-07-31..2025-07-31': true, '2025-08-01..2025-08-01': false });
            await inUse(c, { '2025-07-31..2025-07-31': false, '2025-08-01..2025-08-01': true, '2025-11-01..2025-11-01': false });
        });

        it('does not count a venue while the activity was not running', async () => {
            const [replaced, held, afterwards] = [await venue('Replaced'), await venue('Held'), await venue('Afterwards')];
            await activity(
                [[replaced, '2025-01-01'], [held, '2025-02-01'], [afterwards, '2025-06-01']],
                { start: '2025-03-01', end: '2025-05-31', status: 'COMPLETED' }
            );
            await inUse(replaced, { '2025-01-01..2025-12-31': false, '2025-01-01..': false, '..2025-12-31': false });
            await inUse(held, { '2025-02-01..2025-02-28': false, '2025-03-01..2025-03-01': true });
            await inUse(afterwards, { '2025-01-01..2025-12-31': false, '2025-06-01..': false });
        });
    });

    describe('by resident', () => {
        it('lists a home from the day the resident moved in to the day before they moved out', async () => {
            const [old, current] = [await venue('Old'), await venue('Current')];
            await person([[old, '2025-02-01'], [current, '2025-06-15']]);
            await inUse(old, {
                '2025-01-31..2025-01-31': false,
                '2025-02-01..2025-02-01': true,
                '2025-06-14..2025-06-14': true,
                '2025-06-15..2025-06-15': false,
                '2025-01-01..2025-12-31': true,
            });
            await inUse(current, { '2025-06-14..2025-06-14': false, '2025-06-15..2025-06-15': true, '2040-01-01..2040-01-01': true });
        });

        it('takes an undated address as a home since ever', async () => {
            const [first, second] = [await venue('First'), await venue('Second')];
            await person([[second, '2025-06-15'], [first, null]]);
            await inUse(first, { '1950-01-01..1950-01-01': true, '..1950-01-01': true, '2025-06-15..2025-06-15': false });
        });

        it('ends several undated addresses at the first dated one', async () => {
            const [a, b, c] = [await venue('A'), await venue('B'), await venue('C')];
            await person([[a, null], [b, null], [c, '2025-06-15']]);
            for (const v of [a, b]) await inUse(v, { '2025-06-14..2025-06-14': true, '2025-06-15..2025-06-15': false });
        });

        it('does not list the home of a resident who has died', async () => {
            const [home, movedInLater] = [await venue('Home'), await venue('Later')];
            await person([[home, null]], '2025-04-10');
            await person([[movedInLater, '2025-05-01']], '2025-04-10');
            await inUse(home, { '2025-04-10..2025-04-10': true, '2025-04-11..2025-04-11': false });
            await inUse(movedInLater, { '2025-01-01..2025-12-31': false, '2025-05-01..': false });
        });

        it('lists a home as long as one resident remains', async () => {
            const [home, elsewhere] = [await venue('Home'), await venue('Elsewhere')];
            await person([[home, null], [elsewhere, '2025-02-01']]);
            await inUse(home, { '2025-03-01..2025-03-01': false });
            await person([[home, '2025-01-01']]);
            await inUse(home, { '2025-03-01..2025-03-01': true });
        });

        it('compares days, whatever the time of day of a move', async () => {
            const [old, current] = [await venue('Old'), await venue('Current')];
            await person([[old, null], [current, '2025-06-15T21:30:00.000Z']]);
            await inUse(old, { '2025-06-14..2025-06-14': true, '2025-06-15..2025-06-15': false });
            await inUse(current, { '2025-06-14..2025-06-14': false, '2025-06-15..2025-06-15': true });
        });
    });

    describe('with activities and residents together', () => {
        const today = new Date().toISOString().slice(0, 10);

        it('lists the current venues for today, former ones for a period, and all of them without one', async () => {
            const [held, home, former, unused] = [await venue('Held'), await venue('Home'), await venue('Former'), await venue('Unused')];
            await activity([[held, null]], { start: '2025-01-01' });
            await activity([[former, null]], { start: '2024-01-01', end: '2024-06-30', status: 'COMPLETED' });
            await person([[home, null]]);
            const mine = (ids: string[]) => [held, home, former, unused].filter((id) => ids.includes(id));

            expect(mine(await listed(period(today, today)))).toEqual([held, home]);
            expect(mine(await listed(period('2024-02-01', '2024-02-29')))).toEqual([home, former]);
            expect(mine(await listed({}))).toEqual([held, home, former, unused]);
        });

        it('lists and counts a venue once, however many activities and residents it has', async () => {
            const v = await venue('Busy');
            for (let i = 0; i < 3; i++) {
                await activity([[v, null]], { start: '2025-01-01' });
                await person([[v, null]]);
            }
            const ids = await listed({ ...period('2025-02-01', '2025-02-01'), 'filter[name][startsWith]': 'Busy' });
            expect(ids).toEqual([v]);
        });
    });

    describe('with other parameters', () => {
        let north: string;
        let south: string;
        let other: string;

        beforeAll(async () => {
            north = await venue('Combined North');
            south = await venue('Combined South');
            other = await venue('Combined Other', f.cityB);
            await venue('Combined Unused');
            for (const v of [north, south, other]) await person([[v, '2030-01-01']]);
        });

        const combined = { 'filter[name][startsWith]': 'Combined' };
        const inPeriod = period('2030-02-01', '2030-02-01');

        it('applies along with column filters and older plain filters', async () => {
            expect(await listed({ ...combined, ...inPeriod })).toEqual([north, other, south]);
            expect(await listed({ ...combined, ...inPeriod, 'filter[name][contains]': 'South' })).toEqual([south]);
            expect(await listed({ ...combined, ...inPeriod, 'filter[address]': 'combined north' })).toEqual([north]);
            expect(await listed({ ...combined, ...inPeriod, 'filter[venueType][blank]': 'false' })).toEqual([]);
        });

        it('applies along with the geographic area filter and authorization', async () => {
            expect(await listed({ ...combined, ...inPeriod, geographicAreaId: f.cityB })).toEqual([other]);
            expect(await listed({ ...combined, ...inPeriod }, f.editorToken)).toEqual([north, south]);
            expect((await list({ ...inPeriod, geographicAreaId: f.cityB }, f.editorToken)).status).toBe(403);
        });

        it('sorts, paginates and selects fields of the filtered venues', async () => {
            const res = await list({ ...combined, 'filter[name][contains]': f.suffix, ...inPeriod, page: '2', limit: '2', sortBy: 'name', sortOrder: 'desc', fields: 'id' });
            expect(res.status).toBe(200);
            expect(res.body.data).toEqual([{ id: north }]);
            expect(res.body.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });
        });

        it('applies without page or limit, and then paginates anyway', async () => {
            const res = await list({ 'filter[name][contains]': 'Combined', ...inPeriod, geographicAreaId: f.cityB });
            expect(res.status).toBe(200);
            expect(res.body.data.map((v: { id: string }) => v.id)).toEqual([other]);
            expect(res.body.pagination).toMatchObject({ page: 1, total: 1 });
        });
    });

    describe('invalid periods', () => {
        it.each<[string, Query]>([
            ['no date', { 'filter[activeFrom]': 'yesterday' }],
            ['an empty date', { 'filter[activeUntil]': '' }],
            ['a day that does not exist', { 'filter[activeFrom]': '2025-02-30' }],
            ['a time', { 'filter[activeUntil]': '2025-02-01T00:00:00Z' }],
            ['several days', { 'filter[activeFrom]': ['2025-01-01', '2025-02-01'] }],
            ['days in the wrong order', { 'filter[activeFrom]': '2025-02-02', 'filter[activeUntil]': '2025-02-01' }],
        ])('refuses %s', async (_name, query) => {
            const res = await list({ page: '1', ...query });
            expect(res.status).toBe(400);
            expect(res.body.code).toBe('VALIDATION_ERROR');
            expect(res.body.message).toContain('filter[active');
        });
    });
});
