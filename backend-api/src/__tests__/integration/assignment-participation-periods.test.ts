import { createPrismaClient } from '../../utils/prisma.client';
import { AnalyticsService } from '../../services/analytics.service';
import { OptimizedAnalyticsService } from '../../services/analytics/optimized-analytics.service';
import { RoleDistributionService } from '../../services/analytics/role-distribution.service';
import { GeographicAreaRepository } from '../../repositories/geographic-area.repository';
import { TimePeriod } from '../../utils/constants';
import { TestHelpers } from '../utils';

const prisma = createPrismaClient();

/**
 * Participation periods (assignment effectiveFrom/effectiveTo) must be respected by
 * every analytics path. One ongoing activity starting 2025-01-01 with:
 *   p1: whole duration (no dates)
 *   p2: left 2025-03-31
 *   p3: joined 2025-06-01
 *   p4: 2025-01-01..2025-02-28, then rejoined 2025-09-01 (two periods, same role)
 */
describe('Assignment participation periods in analytics', () => {
    const suffix = Date.now();
    const geographicAreaRepository = new GeographicAreaRepository(prisma);
    const analyticsService = new AnalyticsService(prisma, geographicAreaRepository);
    const optimizedService = new OptimizedAnalyticsService(prisma);
    const roleDistributionService = new RoleDistributionService(prisma, geographicAreaRepository);

    let categoryId: string;
    let activityTypeId: string;
    let roleId: string;
    let parentAreaId: string;
    let childAreaId: string;
    let venueId: string;
    let activityId: string;
    const participantIds: string[] = [];

    const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

    beforeAll(async () => {
        const category = await prisma.activityCategory.create({ data: { name: `PeriodCat ${suffix}` } });
        categoryId = category.id;
        const type = await prisma.activityType.create({
            data: { name: `PeriodType ${suffix}`, activityCategoryId: categoryId },
        });
        activityTypeId = type.id;
        roleId = (await TestHelpers.getPredefinedRole(prisma, 'Participant')).id;

        const parent = await prisma.geographicArea.create({
            data: { name: `PeriodParent ${suffix}`, areaType: 'CITY' },
        });
        parentAreaId = parent.id;
        const child = await prisma.geographicArea.create({
            data: { name: `PeriodChild ${suffix}`, areaType: 'NEIGHBOURHOOD', parentGeographicAreaId: parentAreaId },
        });
        childAreaId = child.id;
        const venue = await prisma.venue.create({
            data: { name: `PeriodVenue ${suffix}`, address: '1 Test St', geographicAreaId: childAreaId },
        });
        venueId = venue.id;

        const activity = await prisma.activity.create({
            data: {
                name: `PeriodActivity ${suffix}`,
                activityTypeId,
                startDate: d('2025-01-01'),
                status: 'ACTIVE',
            },
        });
        activityId = activity.id;
        await prisma.activityVenueHistory.create({ data: { activityId, venueId, effectiveFrom: null } });

        for (let i = 1; i <= 4; i++) {
            const p = await prisma.participant.create({ data: { name: `PeriodP${i} ${suffix}` } });
            participantIds.push(p.id);
        }
        const [p1, p2, p3, p4] = participantIds;
        await prisma.assignment.createMany({
            data: [
                { activityId, participantId: p1, roleId },
                { activityId, participantId: p2, roleId, effectiveTo: d('2025-03-31') },
                { activityId, participantId: p3, roleId, effectiveFrom: d('2025-06-01') },
                { activityId, participantId: p4, roleId, effectiveTo: d('2025-02-28') },
                { activityId, participantId: p4, roleId, effectiveFrom: d('2025-09-01') },
            ],
        });
    });

    afterAll(async () => {
        await prisma.assignment.deleteMany({ where: { activityId } });
        await prisma.activityVenueHistory.deleteMany({ where: { activityId } });
        await prisma.activity.deleteMany({ where: { id: activityId } });
        await prisma.participant.deleteMany({ where: { id: { in: participantIds } } });
        await prisma.venue.deleteMany({ where: { id: venueId } });
        await prisma.geographicArea.deleteMany({ where: { id: childAreaId } });
        await prisma.geographicArea.deleteMany({ where: { id: parentAreaId } });
        await prisma.activityType.deleteMany({ where: { id: activityTypeId } });
        await prisma.activityCategory.deleteMany({ where: { id: categoryId } });
        await prisma.$disconnect();
    });

    describe('engagement snapshots (legacy service)', () => {
        it('counts only participants whose period includes the snapshot dates', async () => {
            const metrics = await analyticsService.getEngagementMetrics({
                startDate: d('2025-02-15'),
                endDate: d('2025-07-15'),
                activityTypeIds: [activityTypeId],
            });

            // Feb 15: p1, p2, p4 (first period). Jul 15: p1, p3.
            expect(metrics.activitiesAtStart).toBe(1);
            expect(metrics.participantsAtStart).toBe(3);
            expect(metrics.participationAtStart).toBe(3);
            expect(metrics.participantsAtEnd).toBe(2);
            expect(metrics.participationAtEnd).toBe(2);
        });

        it('counts a rejoined participant again after they return', async () => {
            const metrics = await analyticsService.getEngagementMetrics({
                startDate: d('2025-04-15'),
                endDate: d('2025-10-01'),
                activityTypeIds: [activityTypeId],
            });

            // Apr 15: p1 only. Oct 1: p1, p3, p4 (second period).
            expect(metrics.participantsAtStart).toBe(1);
            expect(metrics.participantsAtEnd).toBe(3);
        });

        it('includes participation on the exact joined and left dates', async () => {
            const metrics = await analyticsService.getEngagementMetrics({
                startDate: d('2025-03-31'),
                endDate: d('2025-06-01'),
                activityTypeIds: [activityTypeId],
            });

            // Mar 31: p1, p2 (last day). Jun 1: p1, p3 (first day).
            expect(metrics.participantsAtStart).toBe(2);
            expect(metrics.participantsAtEnd).toBe(2);
        });

        it('rolls activities up to every ancestor area in the geographic breakdown', async () => {
            const metrics = await analyticsService.getEngagementMetrics({
                activityTypeIds: [activityTypeId],
                geographicAreaIds: [parentAreaId],
            });

            // The venue is in the child area; the parent area includes it too.
            const byArea = new Map(metrics.geographicBreakdown.map((b) => [b.geographicAreaId, b]));
            expect(byArea.get(parentAreaId)).toMatchObject({
                activityCount: 1,
                participantCount: 4,
                participationCount: 5,
                hasChildren: true,
            });
            expect(byArea.get(childAreaId)).toMatchObject({
                activityCount: 1,
                participantCount: 4,
                participationCount: 5,
                hasChildren: false,
            });
        });
    });

    describe('engagement snapshots (optimized SQL service)', () => {
        it('matches the legacy service for period-aware snapshots', async () => {
            const result = await optimizedService.getEngagementMetrics(
                { startDate: d('2025-02-15'), endDate: d('2025-10-01'), activityTypeIds: [activityTypeId] },
                [],
                false
            );

            const columns = result.metadata.columns;
            const row = result.data[0];
            const value = (name: string) => Number(row[columns.indexOf(name)]);

            expect(value('activitiesAtStart')).toBe(1);
            expect(value('participantsAtStart')).toBe(3);
            expect(value('participationAtStart')).toBe(3);
            expect(value('participantsAtEnd')).toBe(3);
            expect(value('participationAtEnd')).toBe(3);
        });
    });

    describe('growth time series', () => {
        it('counts participants only in months that overlap their periods', async () => {
            const metrics = await analyticsService.getGrowthMetrics(
                TimePeriod.MONTH,
                { startDate: d('2025-01-01'), endDate: d('2025-12-31'), activityTypeIds: [activityTypeId] },
                [],
                false
            );

            const month = (m: string) => metrics.timeSeries.find(p => p.date.includes(`2025-${m}`))!;

            expect(month('01').uniqueParticipants).toBe(3); // p1, p2, p4
            expect(month('03').uniqueParticipants).toBe(2); // p1, p2 (last month)
            expect(month('04').uniqueParticipants).toBe(1); // p1
            expect(month('06').uniqueParticipants).toBe(2); // p1, p3
            expect(month('09').uniqueParticipants).toBe(3); // p1, p3, p4 (rejoined)
            expect(month('09').totalParticipation).toBe(3);
        });
    });

    describe('role distribution', () => {
        it('counts only assignments whose period overlaps the date range', async () => {
            const result = await roleDistributionService.getRoleDistribution({
                startDate: d('2025-04-01'),
                endDate: d('2025-05-31'),
                activityTypeIds: [activityTypeId],
            });

            const roleIndex = result.lookups.roles.findIndex(r => r.id === roleId);
            const row = result.data.find(([index]) => index === roleIndex);
            expect(row?.[1]).toBe(1); // p1 only
        });
    });

    describe('geographic breakdown', () => {
        it('counts only participants whose period overlaps the date range', async () => {
            const result = await analyticsService.getGeographicBreakdown(parentAreaId, {
                startDate: d('2025-04-01'),
                endDate: d('2025-05-31'),
                activityTypeIds: [activityTypeId],
            });

            const area = result.data.find(a => a.geographicAreaId === childAreaId);
            expect(area?.activityCount).toBe(1);
            expect(area?.participantCount).toBe(1);
            expect(area?.participationCount).toBe(1);
        });

        it('counts every period when no date range is given', async () => {
            const result = await analyticsService.getGeographicBreakdown(parentAreaId, {
                activityTypeIds: [activityTypeId],
            });

            const area = result.data.find(a => a.geographicAreaId === childAreaId);
            expect(area?.participantCount).toBe(4);
            expect(area?.participationCount).toBe(5); // p4 has two periods
        });
    });
});
