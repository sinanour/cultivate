import { PrismaClient } from '@prisma/client';
import { calculateParticipantCohort } from '../utils/age-cohort.utils';
import { formatDateForCSV, generateCSV } from '../utils/csv.utils';
import {
    currentActivityVenues,
    currentParticipantVenues,
    CurrentVenue,
    GeographicScope,
    inChunks,
} from './geographic-scope.service';

/**
 * CSV exports of venues, participants, activities and activity participation, confined to a geographic
 * scope. Every header is recognised by the importer's auto-mapping, so an export can be edited in a
 * spreadsheet and imported again; dates are written as YYYY-MM-DD.
 */
export class ExportService {
    constructor(private prisma: PrismaClient) { }

    async venuesCsv(scope: GeographicScope): Promise<string> {
        const venues = await this.prisma.venue.findMany({
            where: scope.venueWhere(),
            include: { geographicArea: { select: { name: true } } },
            orderBy: { name: 'asc' },
        });
        return generateCSV({
            columns: ['id', 'name', 'address', 'geographicAreaId', 'geographicAreaName', 'latitude', 'longitude', 'venueType', 'createdAt', 'updatedAt'],
            data: venues.map((v) => ({
                id: v.id,
                name: v.name,
                address: v.address,
                geographicAreaId: v.geographicAreaId,
                geographicAreaName: v.geographicArea.name,
                latitude: v.latitude?.toString() ?? '',
                longitude: v.longitude?.toString() ?? '',
                venueType: v.venueType ?? '',
                createdAt: formatDateForCSV(v.createdAt),
                updatedAt: formatDateForCSV(v.updatedAt),
            })),
        });
    }

    async participantsCsv(scope: GeographicScope): Promise<string> {
        const { ids, current } = await this.participantsInScope(scope);
        const participants = await inChunks(ids, (chunk) =>
            this.prisma.participant.findMany({
                where: { id: { in: chunk } },
                include: { participantPopulations: { include: { population: { select: { name: true } } } } },
            })
        );
        participants.sort((a, b) => a.name.localeCompare(b.name));
        const venues = await this.venuesById([...current.values()]);
        return generateCSV({
            columns: [
                'id', 'name', 'nickname', 'email', 'phone', 'notes', 'dateOfBirth', 'dateOfDeath', 'ageCohort', 'dateOfRegistration',
                'homeVenueName', 'homeVenueAddress', 'homeVenueGeographicArea', 'populations', 'createdAt', 'updatedAt',
            ],
            data: participants.map((p) => {
                const home = venues.get(current.get(p.id)?.venueId ?? '');
                return {
                    id: p.id,
                    name: p.name,
                    nickname: p.nickname ?? '',
                    email: p.email ?? '',
                    phone: p.phone ?? '',
                    notes: p.notes ?? '',
                    dateOfBirth: formatDateForCSV(p.dateOfBirth),
                    dateOfDeath: formatDateForCSV(p.dateOfDeath),
                    ageCohort: calculateParticipantCohort(p),
                    dateOfRegistration: formatDateForCSV(p.dateOfRegistration),
                    homeVenueName: home?.name ?? '',
                    homeVenueAddress: home?.address ?? '',
                    homeVenueGeographicArea: home?.geographicAreaId ?? '',
                    populations: p.participantPopulations.map((pp) => pp.population.name).join('; '),
                    createdAt: formatDateForCSV(p.createdAt),
                    updatedAt: formatDateForCSV(p.updatedAt),
                };
            }),
        });
    }

    async activitiesCsv(scope: GeographicScope): Promise<string> {
        const { ids, current } = await this.activitiesInScope(scope);
        const activities = await inChunks(ids, (chunk) =>
            this.prisma.activity.findMany({
                where: { id: { in: chunk } },
                include: { activityType: { include: { activityCategory: true } } },
            })
        );
        activities.sort((a, b) => a.name.localeCompare(b.name) || a.startDate.getTime() - b.startDate.getTime());
        const venues = await this.venuesById([...current.values()]);
        return generateCSV({
            columns: [
                'id', 'name', 'activityTypeId', 'activityTypeName', 'activityCategoryId', 'activityCategoryName', 'startDate',
                'endDate', 'status', 'additionalParticipantCount', 'notes', 'venueName', 'venueAddress', 'venueGeographicArea',
                'createdAt', 'updatedAt',
            ],
            data: activities.map((a) => {
                const venue = venues.get(current.get(a.id)?.venueId ?? '');
                return {
                    id: a.id,
                    name: a.name,
                    activityTypeId: a.activityTypeId,
                    activityTypeName: a.activityType.name,
                    activityCategoryId: a.activityType.activityCategoryId,
                    activityCategoryName: a.activityType.activityCategory.name,
                    startDate: formatDateForCSV(a.startDate),
                    endDate: formatDateForCSV(a.endDate),
                    status: a.status,
                    additionalParticipantCount: a.additionalParticipantCount ?? '',
                    notes: a.notes ?? '',
                    venueName: venue?.name ?? '',
                    venueAddress: venue?.address ?? '',
                    venueGeographicArea: venue?.geographicAreaId ?? '',
                    createdAt: formatDateForCSV(a.createdAt),
                    updatedAt: formatDateForCSV(a.updatedAt),
                };
            }),
        });
    }

    /** One row per participation period of the activities in scope, headed with the importer's labels. */
    async participationCsv(scope: GeographicScope): Promise<string> {
        const { ids } = await this.activitiesInScope(scope);
        const assignments = await inChunks(ids, (chunk) =>
            this.prisma.assignment.findMany({
                where: { activityId: { in: chunk } },
                include: {
                    activity: { include: { activityType: { select: { name: true } } } },
                    participant: { select: { id: true, name: true, email: true } },
                    role: { select: { name: true } },
                },
            })
        );
        assignments.sort(
            (a, b) =>
                a.activity.name.localeCompare(b.activity.name) ||
                a.activity.startDate.getTime() - b.activity.startDate.getTime() ||
                a.participant.name.localeCompare(b.participant.name) ||
                (a.effectiveFrom?.getTime() ?? 0) - (b.effectiveFrom?.getTime() ?? 0)
        );
        return generateCSV({
            columns: [
                'Activity ID', 'Activity name', 'Activity type', 'Start date', 'Participant ID', 'Participant name', 'Email',
                'Role', 'Joined', 'Left', 'Participation notes',
            ],
            data: assignments.map((a) => ({
                'Activity ID': a.activityId,
                'Activity name': a.activity.name,
                'Activity type': a.activity.activityType.name,
                'Start date': formatDateForCSV(a.activity.startDate),
                'Participant ID': a.participantId,
                'Participant name': a.participant.name,
                Email: a.participant.email ?? '',
                Role: a.role.name,
                Joined: formatDateForCSV(a.effectiveFrom),
                Left: formatDateForCSV(a.effectiveTo),
                'Participation notes': a.notes ?? '',
            })),
        });
    }

    // ------------------------------------------------------------ helpers

    private async participantsInScope(scope: GeographicScope) {
        const candidates = scope.isUnrestricted
            ? (await this.prisma.participant.findMany({ select: { id: true } })).map((p) => p.id)
            : (await this.prisma.participantAddressHistory.findMany({
                where: { venue: scope.venueWhere() },
                select: { participantId: true },
                distinct: ['participantId'],
            })).map((h) => h.participantId);
        const current = await currentParticipantVenues(this.prisma, candidates);
        return { ids: candidates.filter((id) => scope.includesCurrentVenue(current.get(id))), current };
    }

    private async activitiesInScope(scope: GeographicScope) {
        const candidates = scope.isUnrestricted
            ? (await this.prisma.activity.findMany({ select: { id: true } })).map((a) => a.id)
            : (await this.prisma.activityVenueHistory.findMany({
                where: { venue: scope.venueWhere() },
                select: { activityId: true },
                distinct: ['activityId'],
            })).map((h) => h.activityId);
        const current = await currentActivityVenues(this.prisma, candidates);
        return { ids: candidates.filter((id) => scope.includesCurrentVenue(current.get(id))), current };
    }

    private async venuesById(current: Array<CurrentVenue | null>) {
        const ids = [...new Set(current.filter((c): c is CurrentVenue => !!c).map((c) => c.venueId))];
        const venues = await inChunks(ids, (chunk) =>
            this.prisma.venue.findMany({ where: { id: { in: chunk } }, select: { id: true, name: true, address: true, geographicAreaId: true } })
        );
        return new Map(venues.map((v) => [v.id, v]));
    }
}
