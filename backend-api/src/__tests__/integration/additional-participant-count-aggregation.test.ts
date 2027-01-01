import { createPrismaClient } from '../../utils/prisma.client';
import { AnalyticsService } from '../../services/analytics.service';
import { OptimizedAnalyticsService } from '../../services/analytics/optimized-analytics.service';
import { RoleDistributionService } from '../../services/analytics/role-distribution.service';
import { GeographicAreaRepository } from '../../repositories/geographic-area.repository';
import { TestHelpers } from '../utils';
import { stub } from '../utils/stub';

const prisma = createPrismaClient();

/**
 * Regression tests for SQL aggregation over the activities ⟕ assignments join:
 *   - additionalParticipantCount must be added once per activity, not once per assignment row
 *   - a participant in several matching populations must be counted once
 *
 * One ongoing activity with additionalParticipantCount = 10 and three assigned
 * participants (p1, p2, p3). p1 belongs to populations A and B; p2 and p3 to none.
 */
describe('Additional participant count and population filter aggregation', () => {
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
    const populationIds: string[] = [];

    beforeAll(async () => {
        const category = await prisma.activityCategory.create({ data: { name: `AddlCat ${suffix}` } });
        categoryId = category.id;
        activityTypeId = (await prisma.activityType.create({
            data: { name: `AddlType ${suffix}`, activityCategoryId: categoryId },
        })).id;
        roleId = (await TestHelpers.getPredefinedRole(prisma, 'Participant')).id;

        parentAreaId = (await prisma.geographicArea.create({
            data: { name: `AddlParent ${suffix}`, areaType: 'CITY' },
        })).id;
        childAreaId = (await prisma.geographicArea.create({
            data: { name: `AddlChild ${suffix}`, areaType: 'NEIGHBOURHOOD', parentGeographicAreaId: parentAreaId },
        })).id;
        venueId = (await prisma.venue.create({
            data: { name: `AddlVenue ${suffix}`, address: '2 Test St', geographicAreaId: childAreaId },
        })).id;

        activityId = (await prisma.activity.create({
            data: {
                name: `AddlActivity ${suffix}`,
                activityTypeId,
                startDate: new Date('2025-01-01T00:00:00.000Z'),
                status: 'ACTIVE',
                additionalParticipantCount: 10,
            },
        })).id;
        await prisma.activityVenueHistory.create({ data: { activityId, venueId, effectiveFrom: null } });

        for (const name of ['A', 'B']) {
            populationIds.push((await prisma.population.create({ data: { name: `AddlPop${name} ${suffix}` } })).id);
        }
        for (let i = 1; i <= 3; i++) {
            participantIds.push((await prisma.participant.create({ data: { name: `AddlP${i} ${suffix}` } })).id);
        }
        await prisma.participantPopulation.createMany({
            data: populationIds.map(populationId => ({ participantId: participantIds[0], populationId })),
        });
        await prisma.assignment.createMany({
            data: participantIds.map(participantId => ({ activityId, participantId, roleId })),
        });
    });

    afterAll(async () => {
        await prisma.assignment.deleteMany({ where: { activityId } });
        await prisma.activityVenueHistory.deleteMany({ where: { activityId } });
        await prisma.activity.deleteMany({ where: { id: activityId } });
        await prisma.participantPopulation.deleteMany({ where: { participantId: { in: participantIds } } });
        await prisma.participant.deleteMany({ where: { id: { in: participantIds } } });
        await prisma.population.deleteMany({ where: { id: { in: populationIds } } });
        await prisma.venue.deleteMany({ where: { id: venueId } });
        await prisma.geographicArea.deleteMany({ where: { id: childAreaId } });
        await prisma.geographicArea.deleteMany({ where: { id: parentAreaId } });
        await prisma.activityType.deleteMany({ where: { id: activityTypeId } });
        await prisma.activityCategory.deleteMany({ where: { id: categoryId } });
        await prisma.$disconnect();
    });

    const engagementValue = async (filters: Record<string, unknown>, groupBy: string[] = []) => {
        const result = await optimizedService.getEngagementMetrics(
            { activityTypeIds: [activityTypeId], groupBy: stub(groupBy), ...filters },
            [],
            false
        );
        const row = result.data[0];
        return (name: string) => Number(row[result.metadata.columns.indexOf(name)]);
    };

    describe('engagement (optimized SQL)', () => {
        it('adds additionalParticipantCount once per activity (current date)', async () => {
            const value = await engagementValue({});
            expect(value('uniqueParticipants')).toBe(3);
            expect(value('totalParticipation')).toBe(13); // 3 individuals + 10 additional
        });

        it('adds additionalParticipantCount once per activity (date range)', async () => {
            const value = await engagementValue({
                startDate: new Date('2025-02-01T00:00:00.000Z'),
                endDate: new Date('2025-03-01T00:00:00.000Z'),
            });
            expect(value('participationAtStart')).toBe(13);
            expect(value('participationAtEnd')).toBe(13);
        });

        it('adds additionalParticipantCount once per activity when grouped', async () => {
            const value = await engagementValue({}, ['activityType']);
            expect(value('totalParticipation')).toBe(13);
        });

        it('counts a participant in several matching populations once', async () => {
            const value = await engagementValue({ populationIds });
            expect(value('activeActivities')).toBe(1);
            expect(value('uniqueParticipants')).toBe(1);
            expect(value('totalParticipation')).toBe(11); // p1 + 10 additional
        });
    });

    describe('geographic breakdown', () => {
        const childArea = async (filters: Record<string, unknown> = {}) => {
            const result = await analyticsService.getGeographicBreakdown(parentAreaId, {
                activityTypeIds: [activityTypeId],
                ...filters,
            });
            return result.data.find(a => a.geographicAreaId === childAreaId)!;
        };

        it('adds additionalParticipantCount once per activity', async () => {
            const area = await childArea();
            expect(area.participantCount).toBe(3);
            expect(area.participationCount).toBe(13);
        });

        it('counts only (and only once) participants in the filtered populations', async () => {
            const area = await childArea({ populationIds });
            expect(area.activityCount).toBe(1);
            expect(area.participantCount).toBe(1);
            expect(area.participationCount).toBe(11);
        });
    });

    describe('role distribution', () => {
        it('counts a participant in several matching populations once', async () => {
            const result = await roleDistributionService.getRoleDistribution({
                activityTypeIds: [activityTypeId],
                populationIds,
            });
            const roleIndex = result.lookups.roles.findIndex(r => r.id === roleId);
            const row = result.data.find(([index]) => index === roleIndex);
            expect(row?.[1]).toBe(11); // p1 + 10 additional (attributed to the Participant role)
        });
    });
});
