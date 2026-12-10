import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { AuthService } from '../../services/auth.service';
import { GeographicAuthorizationService } from '../../services/geographic-authorization.service';
import { UserRepository } from '../../repositories/user.repository';
import { UserGeographicAuthorizationRepository } from '../../repositories/user-geographic-authorization.repository';
import { GeographicAreaRepository } from '../../repositories/geographic-area.repository';
import { TestHelpers } from '../utils/test-helpers';

/**
 * Two cities with a venue, a participant and an activity each, an editor restricted to city A, and an
 * unrestricted administrator. For tests of geographic scope in bulk edit, import and export.
 *
 *   cityA ── neighbourhoodA ── venueA (pA lives here, actA runs here)
 *         └─ venueA2
 *   cityB ── venueB (pB lives here, actB runs here)
 *   pNone: a participant with no home venue
 */
export interface ScopeFixture {
    suffix: string;
    cityA: string;
    neighbourhoodA: string;
    cityB: string;
    venueA: string;
    venueA2: string;
    venueB: string;
    pA: string;
    pB: string;
    pNone: string;
    actA: string;
    actB: string;
    activityTypeId: string;
    activityTypeName: string;
    populationId: string;
    populationName: string;
    editorToken: string;
    adminToken: string;
    editorId: string;
    adminId: string;
}

export const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

export async function createScopeFixture(prisma: PrismaClient, label: string): Promise<ScopeFixture> {
    const suffix = `${label} ${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const area = (name: string, parentGeographicAreaId?: string) =>
        prisma.geographicArea.create({
            data: { name: `${name} ${suffix}`, areaType: parentGeographicAreaId ? 'NEIGHBOURHOOD' : 'CITY', parentGeographicAreaId },
        });
    const cityA = await area('CityA');
    const neighbourhoodA = await area('NeighbourhoodA', cityA.id);
    const cityB = await area('CityB');

    const venue = (name: string, geographicAreaId: string) =>
        prisma.venue.create({ data: { name: `${name} ${suffix}`, address: `${name} Street ${suffix}`, geographicAreaId } });
    const venueA = await venue('VenueA', neighbourhoodA.id);
    const venueA2 = await venue('VenueA2', cityA.id);
    const venueB = await venue('VenueB', cityB.id);

    const participant = async (name: string, venueId?: string) => {
        const p = await prisma.participant.create({ data: { name: `${name} ${suffix}` } });
        if (venueId) await prisma.participantAddressHistory.create({ data: { participantId: p.id, venueId, effectiveFrom: null } });
        return p;
    };
    const pA = await participant('PersonA', venueA.id);
    const pB = await participant('PersonB', venueB.id);
    const pNone = await participant('PersonNone');

    const type = await TestHelpers.getPredefinedActivityType(prisma, 'Ruhi Book 01');
    const activity = async (name: string, venueId: string) => {
        const a = await prisma.activity.create({
            data: { name: `${name} ${suffix}`, activityTypeId: type.id, startDate: day('2025-01-01'), status: 'ACTIVE' },
        });
        await prisma.activityVenueHistory.create({ data: { activityId: a.id, venueId, effectiveFrom: null } });
        return a;
    };
    const actA = await activity('ActivityA', venueA.id);
    const actB = await activity('ActivityB', venueB.id);

    const population = await prisma.population.create({ data: { name: `Population ${suffix}` } });

    const passwordHash = await bcrypt.hash('secret-123', 4);
    const slug = suffix.replace(/[^a-z0-9]/gi, '').toLowerCase();
    const editor = await prisma.user.create({ data: { email: `scope-editor-${slug}@test.com`, passwordHash, role: UserRole.EDITOR } });
    const admin = await prisma.user.create({ data: { email: `scope-admin-${slug}@test.com`, passwordHash, role: UserRole.ADMINISTRATOR } });
    await prisma.userGeographicAuthorization.create({
        data: { userId: editor.id, geographicAreaId: cityA.id, ruleType: 'ALLOW', createdBy: admin.id },
    });

    const userRepository = new UserRepository(prisma);
    const authService = new AuthService(
        userRepository,
        new GeographicAuthorizationService(
            new UserGeographicAuthorizationRepository(prisma),
            new GeographicAreaRepository(prisma),
            userRepository
        )
    );
    const editorToken = (await authService.login({ email: editor.email, password: 'secret-123' })).accessToken;
    const adminToken = (await authService.login({ email: admin.email, password: 'secret-123' })).accessToken;

    return {
        suffix,
        cityA: cityA.id,
        neighbourhoodA: neighbourhoodA.id,
        cityB: cityB.id,
        venueA: venueA.id,
        venueA2: venueA2.id,
        venueB: venueB.id,
        pA: pA.id,
        pB: pB.id,
        pNone: pNone.id,
        actA: actA.id,
        actB: actB.id,
        activityTypeId: type.id,
        activityTypeName: type.name,
        populationId: population.id,
        populationName: population.name,
        editorToken,
        adminToken,
        editorId: editor.id,
        adminId: admin.id,
    };
}

/** Delete everything the fixture created, and anything tests created in its areas or with its suffix. */
export async function destroyScopeFixture(prisma: PrismaClient, f: ScopeFixture): Promise<void> {
    const areaIds = [f.neighbourhoodA, f.cityA, f.cityB];
    const venues = (await prisma.venue.findMany({ where: { OR: [{ geographicAreaId: { in: areaIds } }, { name: { contains: f.suffix } }] }, select: { id: true } })).map((v) => v.id);
    const activities = (await prisma.activity.findMany({
        where: { OR: [{ name: { contains: f.suffix } }, { activityVenueHistory: { some: { venueId: { in: venues } } } }] },
        select: { id: true },
    })).map((a) => a.id);
    const participants = (await prisma.participant.findMany({
        where: { OR: [{ name: { contains: f.suffix } }, { addressHistory: { some: { venueId: { in: venues } } } }] },
        select: { id: true },
    })).map((p) => p.id);
    await prisma.assignment.deleteMany({ where: { OR: [{ activityId: { in: activities } }, { participantId: { in: participants } }] } });
    await prisma.activityVenueHistory.deleteMany({ where: { OR: [{ activityId: { in: activities } }, { venueId: { in: venues } }] } });
    await prisma.participantAddressHistory.deleteMany({ where: { OR: [{ participantId: { in: participants } }, { venueId: { in: venues } }] } });
    await prisma.participantPopulation.deleteMany({ where: { OR: [{ participantId: { in: participants } }, { populationId: f.populationId }] } });
    await prisma.activity.deleteMany({ where: { id: { in: activities } } });
    await prisma.participant.deleteMany({ where: { id: { in: participants } } });
    await prisma.venue.deleteMany({ where: { id: { in: venues } } });
    await prisma.population.deleteMany({ where: { id: f.populationId } });
    await prisma.userGeographicAuthorization.deleteMany({ where: { userId: { in: [f.editorId, f.adminId] } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: [f.editorId, f.adminId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [f.editorId, f.adminId] } } });
    await prisma.geographicArea.deleteMany({ where: { id: { in: [f.neighbourhoodA] } } });
    await prisma.geographicArea.deleteMany({ where: { id: { in: [f.cityA, f.cityB] } } });
}
