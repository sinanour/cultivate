import request from 'supertest';
import { createPrismaClient } from '../../utils/prisma.client';
import app from '../../index';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

const prisma = createPrismaClient();

type RowType = 'venues' | 'participants' | 'activities' | 'participation';

describe('CSV exports follow the import templates', () => {
    let f: ScopeFixture;

    const parse = async (token: string, csv: string) => {
        const res = await request(app)
            .post('/api/v1/imports/parse')
            .set('Authorization', `Bearer ${token}`)
            .attach('file', Buffer.from(csv, 'utf8'), 'export.csv');
        expect(res.status).toBe(200);
        return res.body.data as { headers: string[]; rows: string[][]; suggestedMappings: Record<RowType, Record<string, string>> };
    };

    const preview = async (rowType: RowType, csv: string) => {
        const { headers, rows, suggestedMappings } = await parse(f.adminToken, csv);
        const res = await request(app)
            .post('/api/v1/imports/preview')
            .set('Authorization', `Bearer ${f.adminToken}`)
            .send({ rowType, headers, rows, mapping: suggestedMappings[rowType], options: { dateOrder: 'MDY' } });
        expect(res.status).toBe(200);
        return res.body.data;
    };

    const paths: Record<RowType, string> = {
        venues: 'venues/export',
        participants: 'participants/export',
        activities: 'activities/export',
        participation: 'activities/participation/export',
    };
    const rowTypes = Object.keys(paths) as RowType[];
    const exportCsv = async (rowType: RowType, token: string) => {
        const res = await request(app).get(`/api/v1/${paths[rowType]}`).query({ geographicAreaId: f.cityA }).set('Authorization', `Bearer ${token}`);
        expect(res.status).toBe(200);
        return res.text;
    };
    /** Rows as header → value. */
    const read = async (rowType: RowType) => {
        const { headers, rows } = await parse(f.adminToken, await exportCsv(rowType, f.editorToken));
        return rows.map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
    };
    let tricky: string;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'Export');
        // Something in every column.
        await prisma.venue.update({ where: { id: f.venueA }, data: { venueType: 'PUBLIC_BUILDING', latitude: 12.5, longitude: -45.25 } });
        await prisma.participant.update({
            where: { id: f.pA },
            data: {
                nickname: 'Pat', email: `pa-${f.pA}@example.com`, phone: '555-1', notes: 'Line one\nLine "two"',
                dateOfBirth: day('1950-05-05'), dateOfDeath: day('2025-09-09'), dateOfRegistration: day('2020-02-02'),
            },
        });
        await prisma.participantAddressHistory.create({ data: { participantId: f.pA, venueId: f.venueA, effectiveFrom: day('2022-02-02') } });
        tricky = (await prisma.population.create({ data: { name: `Youth, junior ${f.suffix}` } })).id;
        for (const populationId of [f.populationId, tricky]) {
            await prisma.participantPopulation.create({ data: { participantId: f.pA, populationId } });
        }
        await prisma.activity.update({
            where: { id: f.actA },
            data: { endDate: day('2025-12-01'), status: 'COMPLETED', notes: 'Weekly', additionalParticipantCount: 4 },
        });
        await prisma.activityVenueHistory.create({ data: { activityId: f.actA, venueId: f.venueA, effectiveFrom: day('2025-02-02') } });
        const role = await prisma.role.findFirstOrThrow({ where: { name: 'Participant' } });
        await prisma.assignment.deleteMany({ where: { activityId: f.actA } });
        await prisma.assignment.create({
            data: { activityId: f.actA, participantId: f.pA, roleId: role.id, effectiveFrom: day('2025-03-01'), effectiveTo: day('2025-04-01'), notes: 'Helped' },
        });
        // Takes part in an activity in city A but lives in city B.
        await prisma.participant.update({ where: { id: f.pB }, data: { phone: '555-secret', dateOfBirth: day('1980-08-08') } });
        await prisma.assignment.create({ data: { activityId: f.actA, participantId: f.pB, roleId: role.id } });
    });

    afterAll(async () => {
        await prisma.participantPopulation.deleteMany({ where: { populationId: tricky } });
        await prisma.population.delete({ where: { id: tricky } });
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    it.each(rowTypes)('%s: the template’s columns in its order, plus IDs, all mapped', async (rowType) => {
        const catalog = (await request(app).get('/api/v1/imports/fields').set('Authorization', `Bearer ${f.adminToken}`)).body.data;
        const fields = catalog.rowTypes
            .find((t: { key: string }) => t.key === rowType)
            .slots.flatMap((slot: string) => catalog.fields.filter((x: { slot: string }) => x.slot === slot));
        const parsed = await parse(f.adminToken, await exportCsv(rowType, f.adminToken));
        expect(parsed.headers).toEqual(fields.map((x: { label: string }) => x.label));
        expect(Object.values(parsed.suggestedMappings[rowType])).toEqual(fields.map((x: { key: string }) => x.key));
    });

    it.each(rowTypes)('%s: importing the export unchanged changes nothing', async (rowType) => {
        const { summary, rows } = await preview(rowType, await exportCsv(rowType, f.adminToken));
        expect(rows.filter((r: { status: string }) => r.status !== 'unchanged')).toEqual([]);
        expect(summary.unchanged).toBeGreaterThan(0);
    });

    it('fills in every column, in words', async () => {
        const row = (await read('participation')).find((r) => r['Participant ID'] === f.pA)!;
        expect(row).toEqual({
            Role: 'Participant', Joined: '2025-03-01', Left: '2025-04-01', 'Participation notes': 'Helped',
            'Activity ID': f.actA, 'Activity name': `ActivityA ${f.suffix}`, 'Activity type': f.activityTypeName, Status: 'Completed',
            'Start date': '2025-01-01', 'End date': '2025-12-01', 'Activity notes': 'Weekly', 'Additional participants': '4',
            'Participant ID': f.pA, 'Participant name': `PersonA ${f.suffix}`, Nickname: 'Pat', Email: `pa-${f.pA}@example.com`, Phone: '555-1',
            'Date of birth': '1950-05-05', 'Date of death': '2025-09-09', 'Date of registration': '2020-02-02',
            'Participant notes': 'Line one\nLine "two"', Populations: expect.stringContaining(f.populationName),
            'Activity venue name': `VenueA ${f.suffix}`, 'Activity venue address': `VenueA Street ${f.suffix}`,
            'Activity venue geographic area': `NeighbourhoodA ${f.suffix}`, 'Activity venue geographic area type': 'Neighbourhood', 'At venue since': '2025-02-02',
            'Home venue name': `VenueA ${f.suffix}`, 'Home venue address': `VenueA Street ${f.suffix}`,
            'Home venue geographic area': `NeighbourhoodA ${f.suffix}`, 'Home venue geographic area type': 'Neighbourhood', 'Home since': '2022-02-02',
        });
        expect(row.Populations.split('; ').sort()).toEqual([f.populationName, tricky].sort());
        expect((await read('venues')).find((r) => r['Venue ID'] === f.venueA)).toMatchObject({
            'Venue type': 'Public building', Latitude: '12.5', Longitude: '-45.25',
        });
    });

    it('names participants from outside the user’s areas without their other details', async () => {
        const row = (await read('participation')).find((r) => r['Participant ID'] === f.pB)!;
        expect(row).toMatchObject({ 'Participant name': `PersonB ${f.suffix}`, Phone: '', 'Date of birth': '', 'Home venue name': '', 'Home venue address': '' });
    });

    it('writes the ID of a geographic area whose name is not unique', async () => {
        const twin = await prisma.geographicArea.create({ data: { name: `NeighbourhoodA ${f.suffix}`, areaType: 'NEIGHBOURHOOD', parentGeographicAreaId: f.cityA } });
        try {
            expect((await read('venues')).find((r) => r['Venue ID'] === f.venueA)!['Geographic area']).toBe(f.neighbourhoodA);
            const report = await preview('venues', await exportCsv('venues', f.adminToken));
            expect(report.summary).toMatchObject({ errors: 0, imported: 0 });
        } finally {
            await prisma.geographicArea.delete({ where: { id: twin.id } });
        }
    });
});
