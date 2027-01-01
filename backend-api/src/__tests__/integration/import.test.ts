import request from 'supertest';
import { createPrismaClient } from '../../utils/prisma.client';
import app from '../../index';
import { createScopeFixture, day, destroyScopeFixture, ScopeFixture } from '../helpers/scope-fixture.helper';

const prisma = createPrismaClient();

type RowType = 'venues' | 'participants' | 'activities' | 'participation';

describe('Mapped CSV import', () => {
    let f: ScopeFixture;

    beforeAll(async () => {
        f = await createScopeFixture(prisma, 'Import');
    });

    afterAll(async () => {
        await destroyScopeFixture(prisma, f);
        await prisma.$disconnect();
    });

    const parse = async (token: string, csv: string, fileName = 'data.csv') => {
        const res = await request(app)
            .post('/api/v1/imports/parse')
            .set('Authorization', `Bearer ${token}`)
            .attach('file', Buffer.from(csv, 'utf8'), fileName);
        expect(res.status).toBe(200);
        return res.body.data as {
            headers: string[];
            rows: string[][];
            suggestedMappings: Record<RowType, Record<string, string>>;
            dateOrder: 'MDY' | 'DMY' | null;
        };
    };

    /** Parse a CSV and run it with the suggested mapping. */
    const run = async (
        step: 'preview' | 'commit',
        token: string,
        rowType: RowType,
        csv: string,
        extra: { options?: object; skipRows?: number[]; geographicAreaId?: string; mapping?: Record<string, string>; fixed?: Record<string, string> } = {}
    ) => {
        const parsed = await parse(token, csv);
        return request(app)
            .post(`/api/v1/imports/${step}`)
            .set('Authorization', `Bearer ${token}`)
            .send({
                rowType,
                headers: parsed.headers,
                rows: parsed.rows,
                mapping: extra.mapping ?? parsed.suggestedMappings[rowType],
                options: { dateOrder: parsed.dateOrder ?? 'MDY', ...extra.options },
                skipRows: extra.skipRows,
                geographicAreaId: extra.geographicAreaId,
                fixed: extra.fixed,
            });
    };

    it('parses semicolon files with a byte-order mark, and suggests mappings and the date order', async () => {
        const parsed = await parse(f.adminToken, '﻿Participant;E-mail;Date of birth\nAna;ana@example.com;25/12/1990\n;;\n');
        expect(parsed.headers).toEqual(['Participant', 'E-mail', 'Date of birth']);
        expect(parsed.rows).toEqual([['Ana', 'ana@example.com', '25/12/1990']]);
        expect(parsed.suggestedMappings.participants).toEqual({ 0: 'participant.name', 1: 'participant.email', 2: 'participant.dateOfBirth' });
        expect(parsed.dateOrder).toBe('DMY');
    });

    it('rejects mappings without a way to identify the records', async () => {
        const res = await run('preview', f.adminToken, 'participation', 'Activity,Role\nX,Tutor\n');
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/Participant name, Email or Participant ID/);
    });

    describe('a flat participation file spanning several tables', () => {
        const s = () => f.suffix;
        const csv = () =>
            [
                'Activity,Type,Start,Activity venue address,Activity venue geographic area,Participant,Email,Home address,Home venue geographic area,Role,Joined',
                `Study Circle ${s()},${f.activityTypeName},2025-02-01,1 Hall Road ${s()},CityA ${s()},Ana ${s()},ana-${f.pA.slice(0, 8)}@example.com,9 Elm St ${s()},NeighbourhoodA ${s()},Tutor,`,
                `Study Circle ${s()},${f.activityTypeName},2025-02-01,1 Hall Road ${s()},CityA ${s()},Ben ${s()},,9 Elm St ${s()},NeighbourhoodA ${s()},,2025-03-01`,
                `ActivityA ${s()},,,,,PersonA ${s()},,,,,2025-01-15`,
            ].join('\n');

        it('previews without writing anything', async () => {
            const res = await run('preview', f.adminToken, 'participation', csv());
            expect(res.status).toBe(200);
            const report = res.body.data;
            expect(report).toMatchObject({ dryRun: true, committed: false, summary: { rows: 3, imported: 3, errors: 0 } });
            expect(report.counts).toMatchObject({
                activities: { created: 1 },
                participants: { created: 2 },
                venues: { created: 2 },
                participation: { created: 3 },
                homeVenues: { created: 2 },
                activityVenues: { created: 1 },
            });
            expect(report.rows[1].actions).toEqual([
                `Created participant “Ben ${s()}”`,
                `Set the home venue of “Ben ${s()}” to “9 Elm St ${s()}”`,
                `Added “Ben ${s()}” in “Study Circle ${s()}” as Participant`,
            ]);
            expect(await prisma.activity.count({ where: { name: `Study Circle ${s()}` } })).toBe(0);
        });

        it('commits the same result, reusing records created by earlier rows', async () => {
            const res = await run('commit', f.adminToken, 'participation', csv());
            expect(res.status).toBe(200);
            expect(res.body.data.committed).toBe(true);

            const activity = await prisma.activity.findFirstOrThrow({
                where: { name: `Study Circle ${s()}` },
                include: { assignments: { include: { role: true, participant: true } }, activityVenueHistory: { include: { venue: true } } },
            });
            expect(activity.status).toBe('ACTIVE');
            expect(activity.activityVenueHistory.map((h) => h.venue.address)).toEqual([`1 Hall Road ${s()}`]);
            expect(activity.assignments.map((a) => [a.participant.name, a.role.name, a.effectiveFrom]).sort()).toEqual([
                [`Ana ${s()}`, 'Tutor', null],
                [`Ben ${s()}`, 'Participant', day('2025-03-01')],
            ]);
            // Ana and Ben share one new home venue, a private residence in neighbourhood A.
            const homes = await prisma.venue.findMany({ where: { address: `9 Elm St ${s()}` } });
            expect(homes).toHaveLength(1);
            expect(homes[0]).toMatchObject({ geographicAreaId: f.neighbourhoodA, venueType: 'PRIVATE_RESIDENCE' });
            expect(await prisma.assignment.count({ where: { activityId: f.actA, participantId: f.pA } })).toBe(1);
        });

        it('is idempotent: importing the file again changes nothing', async () => {
            const res = await run('commit', f.adminToken, 'participation', csv());
            expect(res.body.data.summary).toMatchObject({ rows: 3, imported: 0, unchanged: 3, errors: 0 });
        });
    });

    describe('geographic scope', () => {
        it('only matches, links and creates within the user’s areas', async () => {
            const csv = [
                'Name,Email,Address,Geographic area',
                `PersonB ${f.suffix},,,`, // exists only in city B: would be a new participant without a home
                `New Person ${f.suffix},,VenueB Street ${f.suffix},`, // venue B is outside the scope
                `Other ${f.suffix},,5 New Rd ${f.suffix},CityB ${f.suffix}`, // area outside the scope
                `Fine ${f.suffix},,VenueA Street ${f.suffix},`,
            ].join('\n');
            const res = await run('commit', f.editorToken, 'participants', csv);
            expect(res.status).toBe(200);
            const { rows, committed, summary } = res.body.data;
            expect(committed).toBe(false);
            expect(summary).toMatchObject({ errors: 3, imported: 1 });
            expect(rows[0].errors[0]).toMatch(/give their home venue/);
            expect(rows[1].errors[0]).toMatch(/To create the home venue “VenueB Street .*”, give a geographic area/);
            expect(rows[2].errors[0]).toMatch(/no geographic area in your scope is named .*users without geographic restrictions/);
            expect(await prisma.participant.count({ where: { name: `Fine ${f.suffix}` } })).toBe(0);

            const skipped = await run('commit', f.editorToken, 'participants', csv, { skipRows: [2, 3, 4] });
            expect(skipped.body.data).toMatchObject({ committed: true, summary: { skipped: 3, imported: 1 } });
            expect(await prisma.participant.count({ where: { name: `Fine ${f.suffix}` } })).toBe(1);
        });

        it('does not reveal or update a participant outside the scope through their email', async () => {
            await prisma.participant.update({ where: { id: f.pB }, data: { email: `pb-${f.pB}@example.com` } });
            const res = await run('preview', f.editorToken, 'participants', `Email,Phone\npb-${f.pB}@example.com,555\n`);
            expect(res.body.data.rows[0].errors[0]).toMatch(/outside your geographic area/);
        });

        it('applies the global geographic filter for unrestricted users too', async () => {
            const res = await run('preview', f.adminToken, 'participants', `Name,Phone\nPersonB ${f.suffix},555\n`, { geographicAreaId: f.cityA });
            // Person B is outside the filter, so this would be a new participant, which needs a home venue in the filter.
            expect(res.body.data.rows[0].errors[0]).toMatch(/give their home venue/);
        });
    });

    describe('geographic areas that match nothing', () => {
        const town = () => `Newtown ${f.suffix}`;
        const csv = () =>
            [
                'Venue name,Venue address,Geographic area,Geographic area type',
                `Hall ${f.suffix},1 Main St ${f.suffix},${town()},City`,
                `Library ${f.suffix},2 Main St ${f.suffix},${town().toUpperCase()},`,
            ].join('\n');

        afterAll(async () => {
            const areas = await prisma.geographicArea.findMany({ where: { name: { contains: f.suffix, mode: 'insensitive' }, parentGeographicAreaId: null, id: { notIn: [f.cityA, f.cityB] } } });
            await prisma.venue.deleteMany({ where: { geographicAreaId: { in: areas.map((a) => a.id) } } });
            await prisma.geographicArea.deleteMany({ where: { id: { in: areas.map((a) => a.id) } } });
        });

        it('become one new top-level area, created once and shared by later rows', async () => {
            const preview = await run('preview', f.adminToken, 'venues', csv());
            expect(preview.body.data.summary).toMatchObject({ imported: 2, errors: 0 });
            expect(preview.body.data.counts.geographicAreas).toEqual({ created: 1, updated: 0 });
            expect(preview.body.data.rows[0].actions[0]).toBe(`Created top-level geographic area “${town()}” (city)`);
            expect(await prisma.geographicArea.count({ where: { name: town() } })).toBe(0);

            const res = await run('commit', f.adminToken, 'venues', csv());
            expect(res.body.data.committed).toBe(true);
            const area = await prisma.geographicArea.findFirstOrThrow({ where: { name: town() }, include: { venues: true } });
            expect(area).toMatchObject({ areaType: 'CITY', parentGeographicAreaId: null });
            expect(area.venues.map((v) => v.name).sort()).toEqual([`Hall ${f.suffix}`, `Library ${f.suffix}`]);

            // Imported again, the name now matches the area.
            const again = await run('preview', f.adminToken, 'venues', csv());
            expect(again.body.data.counts.geographicAreas.created).toBe(0);
        });

        it('default to neighbourhoods, and can move a venue (given by ID) into the new area', async () => {
            const res = await run('commit', f.adminToken, 'venues', `Venue ID,Geographic area\n${f.venueA},Elsewhere ${f.suffix}\n`);
            expect(res.body.data.rows[0].actions).toEqual([
                `Created top-level geographic area “Elsewhere ${f.suffix}” (neighbourhood)`,
                `Updated venue “VenueA ${f.suffix}” (geographic area)`,
            ]);
            const venue = await prisma.venue.findFirstOrThrow({ where: { name: `VenueA ${f.suffix}` }, include: { geographicArea: true } });
            expect(venue.geographicArea).toMatchObject({ name: `Elsewhere ${f.suffix}`, areaType: 'NEIGHBOURHOOD' });
            await prisma.venue.update({ where: { id: venue.id }, data: { geographicAreaId: f.neighbourhoodA } });
        });

        it('are errors when creating is off, the type is unknown, or a global filter is set', async () => {
            const other = `Venue name,Venue address,Geographic area\nY ${f.suffix},4 Main St,Other ${f.suffix}\n`;
            const off = await run('preview', f.adminToken, 'venues', other, { options: { createMissing: false } });
            expect(off.body.data.rows[0].errors[0]).toMatch(/creating missing records is turned off/);

            const badType = await run('preview', f.adminToken, 'venues', `Venue name,Venue address,Geographic area,Geographic area type\nX ${f.suffix},3 Main St,Other ${f.suffix},Galaxy\n`);
            expect(badType.body.data.rows[0].errors[0]).toMatch(/“Galaxy” is not a geographic area type/);

            const filtered = await run('preview', f.adminToken, 'venues', other, { geographicAreaId: f.cityA });
            expect(filtered.body.data.rows[0].errors[0]).toMatch(/global geographic area filter cleared/);
            expect(await prisma.geographicArea.count({ where: { name: `Other ${f.suffix}` } })).toBe(0);
        });
    });

    it('reports ambiguous matches instead of guessing', async () => {
        await prisma.participant.create({ data: { name: `Twin ${f.suffix}` } });
        await prisma.participant.create({ data: { name: `Twin ${f.suffix}` } });
        const res = await run('preview', f.adminToken, 'participants', `Name,Phone\nTwin ${f.suffix},1\n`);
        expect(res.body.data.rows[0].errors[0]).toMatch(/2 participants .* are named/);
    });

    describe('values for all rows (fixed values)', () => {
        it('fill in what new activities lack, without changing or narrowing matches', async () => {
            const csv = [
                'Activity,Start date',
                `Fixed One ${f.suffix},2025-06-01`, // its own start date wins
                `Fixed Two ${f.suffix},`, // takes the fixed one
                `ActivityA ${f.suffix},`, // exists (started 2025-01-01): matched, not changed
            ].join('\n');
            const fixed = { 'activity.activityType': f.activityTypeId, 'activity.startDate': '2025-03-15', 'activity.status': 'PLANNED' };
            const res = await run('commit', f.adminToken, 'activities', csv, { fixed });
            expect(res.status).toBe(200);
            expect(res.body.data).toMatchObject({ committed: true, summary: { imported: 2, unchanged: 1 } });
            const created = await prisma.activity.findMany({ where: { name: { startsWith: 'Fixed ' }, AND: { name: { endsWith: f.suffix } } }, orderBy: { name: 'asc' } });
            expect(created.map((a) => [a.name, a.startDate, a.activityTypeId, a.status])).toEqual([
                [`Fixed One ${f.suffix}`, day('2025-06-01'), f.activityTypeId, 'PLANNED'],
                [`Fixed Two ${f.suffix}`, day('2025-03-15'), f.activityTypeId, 'PLANNED'],
            ]);
            expect((await prisma.activity.findUniqueOrThrow({ where: { id: f.actA } })).startDate).toEqual(day('2025-01-01'));
        });

        it('put new venues in the fixed geographic area; existing venues stay where they are', async () => {
            const csv = `Venue name,Venue address\nFixed Hall ${f.suffix},7 Fixed Rd\nVenueA2 ${f.suffix},\n`;
            const res = await run('commit', f.editorToken, 'venues', csv, { fixed: { 'venue.geographicArea': f.neighbourhoodA, 'venue.venueType': 'PUBLIC_BUILDING' } });
            expect(res.body.data).toMatchObject({ committed: true, summary: { imported: 1, unchanged: 1 } });
            const hall = await prisma.venue.findFirstOrThrow({ where: { name: `Fixed Hall ${f.suffix}` } });
            expect(hall).toMatchObject({ geographicAreaId: f.neighbourhoodA, venueType: 'PUBLIC_BUILDING' });
            expect((await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA2 } })).geographicAreaId).toBe(f.cityA);
        });

        it('set the role and dates of new participation periods', async () => {
            const csv = `Activity,Participant\nActivityA ${f.suffix},PersonA ${f.suffix}\n`;
            const fixed = { 'participation.role': 'Tutor', 'participation.joined': '2025-02-01', 'participation.left': '2025-04-30' };
            const res = await run('commit', f.adminToken, 'participation', csv, { fixed });
            expect(res.body.data.rows[0].actions).toEqual([`Added “PersonA ${f.suffix}” in “ActivityA ${f.suffix}” as Tutor`]);
            const period = await prisma.assignment.findFirstOrThrow({ where: { activityId: f.actA, participantId: f.pA, role: { name: 'Tutor' } } });
            expect([period.effectiveFrom, period.effectiveTo]).toEqual([day('2025-02-01'), day('2025-04-30')]);

            // The same file again finds that period through the fixed Joined date.
            const again = await run('preview', f.adminToken, 'participation', csv, { fixed });
            expect(again.body.data.summary).toMatchObject({ unchanged: 1, errors: 0 });
        });

        it('are refused when a field cannot take one, or the value is unusable or out of scope', async () => {
            const csv = `Activity\nX ${f.suffix}\n`;
            const notFixable = await run('preview', f.adminToken, 'activities', csv, { fixed: { 'activity.name': 'X' } });
            expect(notFixable.status).toBe(400);
            expect(notFixable.body.message).toMatch(/Activity name cannot be given one value/);

            const badDate = await run('preview', f.adminToken, 'activities', csv, { fixed: { 'activity.startDate': 'soon' } });
            expect(badDate.status).toBe(400);
            expect(badDate.body.message).toMatch(/Start date: “soon” is not a date/);

            const outside = await run('preview', f.editorToken, 'venues', `Venue name\nY ${f.suffix}\n`, { fixed: { 'venue.geographicArea': f.cityB } });
            expect(outside.status).toBe(400);
            expect(outside.body.message).toMatch(/Geographic area: No geographic area in your scope has the ID/);
        });
    });

    it('round-trips an export: edit names in the file and import it back', async () => {
        const exported = await request(app).get('/api/v1/venues/export').set('Authorization', `Bearer ${f.editorToken}`);
        expect(exported.status).toBe(200);
        const csv: string = exported.text;
        expect(csv).toContain(`VenueA ${f.suffix}`);
        expect(csv).not.toContain(`VenueB ${f.suffix}`); // outside the editor's areas

        const edited = csv.replace(`"VenueA2 ${f.suffix}"`, `"VenueA2 renamed ${f.suffix}"`);
        const res = await run('commit', f.editorToken, 'venues', edited);
        expect(res.body.data).toMatchObject({ committed: true });
        expect(res.body.data.counts.venues).toMatchObject({ created: 0, updated: 1 });
        expect((await prisma.venue.findUniqueOrThrow({ where: { id: f.venueA2 } })).name).toBe(`VenueA2 renamed ${f.suffix}`);
    });

    it('exports participation with headers the importer maps by itself', async () => {
        await prisma.assignment.create({
            data: { activityId: f.actA, participantId: f.pNone, roleId: (await prisma.role.findFirstOrThrow({ where: { name: 'Participant' } })).id, effectiveFrom: day('2025-04-01') },
        });
        const exported = await request(app)
            .get('/api/v1/activities/participation/export')
            .set('Authorization', `Bearer ${f.editorToken}`);
        expect(exported.status).toBe(200);
        expect(exported.text).toContain(`ActivityA ${f.suffix}`);
        expect(exported.text).not.toContain(`ActivityB ${f.suffix}`);
        const res = await run('preview', f.adminToken, 'participation', exported.text);
        expect(res.body.data.summary.errors).toBe(0);
        expect(res.body.data.summary.imported).toBe(0);
    });

    it('limits participant exports to the user’s areas', async () => {
        const res = await request(app).get('/api/v1/participants/export').set('Authorization', `Bearer ${f.editorToken}`);
        expect(res.status).toBe(200);
        expect(res.text).toContain(`PersonA ${f.suffix}`);
        expect(res.text).not.toContain(`PersonB ${f.suffix}`);
        expect(res.text).not.toContain(`PersonNone ${f.suffix}`);
    });
});
