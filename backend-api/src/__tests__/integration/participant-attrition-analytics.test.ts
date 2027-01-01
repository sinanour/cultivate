import { createPrismaClient } from '../../utils/prisma.client';
import { AnalyticsService } from '../../services/analytics.service';
import { OptimizedAnalyticsService } from '../../services/analytics/optimized-analytics.service';
import { RoleDistributionService } from '../../services/analytics/role-distribution.service';
import { GeographicAreaRepository } from '../../repositories/geographic-area.repository';
import { AgeCohort, GroupingDimension, TimePeriod } from '../../utils/constants';
import { TestHelpers } from '../utils';

const prisma = createPrismaClient();
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/**
 * Participation ends with the participant's death in every analytics path. Two ongoing activities:
 *   first, from 2025-01-01:  survivor and deceased (died 2025-03-31)
 *   second, from 2025-06-01: deceased only, assigned before the activity began
 */
describe('Participant attrition in analytics', () => {
    const suffix = Date.now();
    const areaRepository = new GeographicAreaRepository(prisma);
    const analytics = new AnalyticsService(prisma, areaRepository);
    const optimized = new OptimizedAnalyticsService(prisma);
    const roleDistribution = new RoleDistributionService(prisma, areaRepository);

    let categoryId: string;
    let typeId: string;
    let roleId: string;
    let parentAreaId: string;
    let areaId: string;
    let venueId: string;
    const activityIds: string[] = [];
    const participantIds: string[] = [];

    beforeAll(async () => {
        categoryId = (await prisma.activityCategory.create({ data: { name: `AttritionCat ${suffix}` } })).id;
        typeId = (await prisma.activityType.create({ data: { name: `AttritionType ${suffix}`, activityCategoryId: categoryId } })).id;
        roleId = (await TestHelpers.getPredefinedRole(prisma, 'Participant')).id;
        parentAreaId = (await prisma.geographicArea.create({ data: { name: `AttritionCity ${suffix}`, areaType: 'CITY' } })).id;
        areaId = (
            await prisma.geographicArea.create({
                data: { name: `AttritionArea ${suffix}`, areaType: 'NEIGHBOURHOOD', parentGeographicAreaId: parentAreaId },
            })
        ).id;
        venueId = (await prisma.venue.create({ data: { name: `AttritionVenue ${suffix}`, address: '1 St', geographicAreaId: areaId } })).id;

        for (const data of [
            { name: `Survivor ${suffix}`, dateOfBirth: d('1980-01-01') },
            // 14 (Junior Youth) at death; would have turned 15 (Youth) in June
            { name: `Deceased ${suffix}`, dateOfBirth: d('2010-06-15'), dateOfDeath: d('2025-03-31') },
        ]) {
            participantIds.push((await prisma.participant.create({ data })).id);
        }
        for (const [startDate, members] of [
            [d('2025-01-01'), participantIds],
            [d('2025-06-01'), participantIds.slice(1)],
        ] as const) {
            const { id } = await prisma.activity.create({
                data: {
                    name: `AttritionActivity ${suffix}`,
                    activityTypeId: typeId,
                    startDate,
                    status: 'ACTIVE',
                    activityVenueHistory: { create: { venueId, effectiveFrom: null } },
                    assignments: { create: members.map((participantId) => ({ participantId, roleId })) },
                },
            });
            activityIds.push(id);
        }
    });

    afterAll(async () => {
        await prisma.activity.deleteMany({ where: { id: { in: activityIds } } });
        await prisma.participant.deleteMany({ where: { id: { in: participantIds } } });
        await prisma.venue.deleteMany({ where: { id: venueId } });
        await prisma.geographicArea.deleteMany({ where: { id: areaId } });
        await prisma.geographicArea.deleteMany({ where: { id: parentAreaId } });
        await prisma.activityType.deleteMany({ where: { id: typeId } });
        await prisma.activityCategory.deleteMany({ where: { id: categoryId } });
        await prisma.$disconnect();
    });

    const filter = () => ({ activityTypeIds: [typeId] });
    const engagement = async (dates: { startDate?: Date; endDate?: Date }) => {
        const { metadata, data } = await optimized.getEngagementMetrics({ ...dates, ...filter() }, [], false);
        return Object.fromEntries(metadata.columns.map((name: string, i: number) => [name, Number(data[0][i])]));
    };

    it('engagement snapshots count participants up to and including the day they died', async () => {
        const dates = { startDate: d('2025-03-31'), endDate: d('2025-04-01') };
        const expected = { participantsAtStart: 2, participationAtStart: 2, participantsAtEnd: 1, participationAtEnd: 1 };
        expect(await engagement(dates)).toMatchObject(expected);

        const legacy = await analytics.getEngagementMetrics({ ...dates, ...filter() });
        expect(legacy).toMatchObject(expected);
        expect(legacy.activitiesByType[0]).toMatchObject(expected);
        expect(legacy.activitiesByCategory[0]).toMatchObject(expected);
    });

    it('current engagement leaves out the deceased, but all-time totals keep them', async () => {
        expect(await engagement({})).toMatchObject({ activeActivities: 2, uniqueParticipants: 1, totalParticipation: 1 });
        expect(await analytics.getEngagementMetrics(filter())).toMatchObject({
            participantsAtEnd: 1,
            participationAtEnd: 1,
            totalParticipants: 2,
        });
    });

    it('growth counts participants only in periods they were alive in', async () => {
        const { timeSeries } = await analytics.getGrowthMetrics(TimePeriod.MONTH, {
            startDate: d('2025-01-01'),
            endDate: d('2026-01-01'),
            ...filter(),
        });
        expect(timeSeries.map((p) => p.uniqueParticipants)).toEqual([2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
        expect(timeSeries.map((p) => p.totalParticipation)).toEqual([2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
        expect(timeSeries[11].uniqueActivities).toBe(2);
    });

    it('a period containing the death does not count activities that began after it', async () => {
        const { timeSeries } = await analytics.getGrowthMetrics(TimePeriod.YEAR, {
            startDate: d('2025-01-01'),
            endDate: d('2026-01-01'),
            ...filter(),
        });
        expect(timeSeries).toEqual([expect.objectContaining({ uniqueParticipants: 2, totalParticipation: 2, uniqueActivities: 2 })]);
    });

    it('growth by age cohort uses the age at death, and has no series for the deceased', async () => {
        const { groupedTimeSeries } = await analytics.getGrowthMetrics(TimePeriod.YEAR, {
            startDate: d('2025-01-01'),
            endDate: d('2027-01-01'),
            groupBy: GroupingDimension.AGE_COHORT,
            ...filter(),
        });
        const participants = (cohort: AgeCohort) => groupedTimeSeries![cohort].map((p) => p.uniqueParticipants);
        expect(participants(AgeCohort.JUNIOR_YOUTH)).toEqual([1, 0]);
        expect(participants(AgeCohort.YOUTH)).toEqual([0, 0]);
        expect(participants(AgeCohort.ADULT)).toEqual([1, 1]);
        expect(groupedTimeSeries).not.toHaveProperty(AgeCohort.DECEASED);
    });

    it('role distribution leaves out the deceased', async () => {
        const count = async (dates: { startDate?: Date; endDate?: Date }) => {
            const { data } = await roleDistribution.getRoleDistribution({ ...dates, ...filter() });
            return data.reduce((sum, [, n]) => sum + n, 0);
        };
        expect(await count({ startDate: d('2025-03-31'), endDate: d('2025-05-31') })).toBe(2);
        expect(await count({ startDate: d('2025-04-01'), endDate: d('2025-05-31') })).toBe(1);
        expect(await count({ startDate: d('2025-01-01'), endDate: d('2025-12-31') })).toBe(2); // not in the second activity
        expect(await count({})).toBe(1);
    });

    it('geographic breakdown leaves out the deceased', async () => {
        const area = async (dates: { startDate?: Date; endDate?: Date }) =>
            (await analytics.getGeographicBreakdown(parentAreaId, { ...dates, ...filter() })).data[0];
        expect(await area({ startDate: d('2025-04-01'), endDate: d('2025-12-31') })).toMatchObject({
            activityCount: 2,
            participantCount: 1,
            participationCount: 1,
        });
        // All time: everyone who took part, so not the second activity
        expect(await area({})).toMatchObject({ activityCount: 2, participantCount: 2, participationCount: 2 });
    });
});
