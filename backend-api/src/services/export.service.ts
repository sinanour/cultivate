import { Activity, Participant, PrismaClient, Venue } from '@prisma/client';
import { formatDateForCSV, generateCSV } from '../utils/csv.utils';
import {
    currentActivityVenues,
    currentParticipantVenues,
    CurrentVenue,
    GeographicScope,
    inChunks,
} from './geographic-scope.service';
import { fieldsFor, RowType, SlotKey } from './import/import-fields';
import { keyOf } from './import/import-values';

/** Cell values by the name of the import field they belong to. */
type SlotCells = Record<string, string | number | null | undefined>;
type ExportRow = Partial<Record<SlotKey, SlotCells>>;

const PARTICIPANT_INCLUDE = { participantPopulations: { include: { population: { select: { id: true, name: true } } } } } as const;
const ACTIVITY_INCLUDE = { activityType: { select: { name: true } } } as const;

type ExportParticipant = Participant & { participantPopulations: Array<{ population: { id: string; name: string } }> };
type ExportActivity = Activity & { activityType: { name: string } };

/**
 * CSV exports of venues, participants, activities and activity participation, confined to a geographic
 * scope. Each has exactly the columns of the import template of the same row type, plus the ID columns that
 * let an edited export update the records it came from. The columns come from the import field catalog, so
 * the two cannot drift apart.
 */
export class ExportService {
    constructor(private prisma: PrismaClient) { }

    async venuesCsv(scope: GeographicScope): Promise<string> {
        const [venues, areas] = await Promise.all([
            this.prisma.venue.findMany({ where: scope.venueWhere(), orderBy: { name: 'asc' } }),
            this.loadAreas(),
        ]);
        return toCsv('venues', venues.map((v) => ({
            venue: {
                id: v.id,
                name: v.name,
                address: v.address,
                ...areas.cells(v.geographicAreaId),
                venueType: enumLabel(v.venueType),
                latitude: v.latitude?.toString(),
                longitude: v.longitude?.toString(),
            },
        })));
    }

    async participantsCsv(scope: GeographicScope): Promise<string> {
        const { ids, current } = await this.participantsInScope(scope);
        const [participants, venueCells] = await Promise.all([this.participantsById(ids), this.venueCells(current)]);
        participants.sort((a, b) => a.name.localeCompare(b.name));
        return toCsv('participants', participants.map((p) => ({ participant: participantCells(p), homeVenue: venueCells(p.id) })));
    }

    async activitiesCsv(scope: GeographicScope): Promise<string> {
        const { ids, current } = await this.activitiesInScope(scope);
        const [activities, venueCells] = await Promise.all([
            inChunks(ids, (chunk) => this.prisma.activity.findMany({ where: { id: { in: chunk } }, include: ACTIVITY_INCLUDE })),
            this.venueCells(current),
        ]);
        activities.sort((a, b) => a.name.localeCompare(b.name) || a.startDate.getTime() - b.startDate.getTime());
        return toCsv('activities', activities.map((a) => ({ activity: activityCells(a), activityVenue: venueCells(a.id) })));
    }

    /**
     * One row per participation period of the activities in scope. A participant who lives outside the scope is
     * identified only by ID, name and email: their other details and their home are not the caller's to see.
     */
    async participationCsv(scope: GeographicScope): Promise<string> {
        const { ids, current } = await this.activitiesInScope(scope);
        const assignments = await inChunks(ids, (chunk) =>
            this.prisma.assignment.findMany({
                where: { activityId: { in: chunk } },
                include: { activity: { include: ACTIVITY_INCLUDE }, role: { select: { name: true } } },
            })
        );
        const participantIds = [...new Set(assignments.map((a) => a.participantId))];
        const homes = await currentParticipantVenues(this.prisma, participantIds);
        const inScope = (participantId: string) => scope.includesCurrentVenue(homes.get(participantId));
        const [participants, activityVenueCells, homeVenueCells] = await Promise.all([
            this.participantsById(participantIds),
            this.venueCells(current),
            this.venueCells(new Map([...homes].filter(([id]) => inScope(id)))),
        ]);
        const byId = new Map(participants.map((p) => [p.id, p]));
        const rows = assignments.flatMap((assignment) => {
            const participant = byId.get(assignment.participantId);
            return participant ? [{ assignment, participant }] : [];
        });
        rows.sort(
            (a, b) =>
                a.assignment.activity.name.localeCompare(b.assignment.activity.name) ||
                a.assignment.activity.startDate.getTime() - b.assignment.activity.startDate.getTime() ||
                a.participant.name.localeCompare(b.participant.name) ||
                (a.assignment.effectiveFrom?.getTime() ?? 0) - (b.assignment.effectiveFrom?.getTime() ?? 0)
        );
        return toCsv('participation', rows.map(({ assignment, participant }) => ({
            participation: {
                role: assignment.role.name,
                joined: formatDateForCSV(assignment.effectiveFrom),
                left: formatDateForCSV(assignment.effectiveTo),
                notes: assignment.notes,
            },
            activity: activityCells(assignment.activity),
            participant: inScope(participant.id)
                ? participantCells(participant)
                : { id: participant.id, name: participant.name, email: participant.email },
            activityVenue: activityVenueCells(assignment.activityId),
            homeVenue: homeVenueCells(participant.id),
        })));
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

    private participantsById(ids: string[]): Promise<ExportParticipant[]> {
        return inChunks(ids, (chunk) =>
            this.prisma.participant.findMany({ where: { id: { in: chunk } }, include: PARTICIPANT_INCLUDE })
        );
    }

    /** Looks up the home or activity venue cells of a participant or activity, given their current venues. */
    private async venueCells(current: Map<string, CurrentVenue | null>): Promise<(ownerId: string) => SlotCells | undefined> {
        const ids = [...new Set([...current.values()].flatMap((c) => (c ? [c.venueId] : [])))];
        const [venues, areas] = await Promise.all([
            inChunks<Venue>(ids, (chunk) => this.prisma.venue.findMany({ where: { id: { in: chunk } } })),
            this.loadAreas(),
        ]);
        const byId = new Map(venues.map((v) => [v.id, v]));
        return (ownerId) => {
            const now = current.get(ownerId);
            const venue = now && byId.get(now.venueId);
            if (!venue) return undefined;
            return {
                name: venue.name,
                address: venue.address,
                ...areas.cells(venue.geographicAreaId),
                since: formatDateForCSV(now.effectiveFrom),
            };
        };
    }

    /** Geographic areas are written by name, or by ID where several share the name and the importer could not tell. */
    private async loadAreas() {
        const areas = await this.prisma.geographicArea.findMany({ select: { id: true, name: true, areaType: true } });
        const byId = new Map(areas.map((a) => [a.id, a]));
        const uses = new Map<string, number>();
        for (const { name } of areas) uses.set(keyOf(name), (uses.get(keyOf(name)) ?? 0) + 1);
        return {
            cells: (id: string): SlotCells => {
                const area = byId.get(id);
                return {
                    geographicArea: area && uses.get(keyOf(area.name)) === 1 ? area.name : id,
                    geographicAreaType: enumLabel(area?.areaType),
                };
            },
        };
    }
}

function toCsv(rowType: RowType, rows: ExportRow[]): string {
    const fields = fieldsFor(rowType);
    return generateCSV({
        columns: fields.map((f) => f.label),
        data: rows.map((row) => Object.fromEntries(fields.map((f) => [f.label, row[f.slot]?.[f.name] ?? '']))),
    });
}

function participantCells(p: ExportParticipant): SlotCells {
    return {
        id: p.id,
        name: p.name,
        nickname: p.nickname,
        email: p.email,
        phone: p.phone,
        dateOfBirth: formatDateForCSV(p.dateOfBirth),
        dateOfDeath: formatDateForCSV(p.dateOfDeath),
        dateOfRegistration: formatDateForCSV(p.dateOfRegistration),
        notes: p.notes,
        // The importer splits lists on these separators, so a name containing one is written as its ID.
        populations: p.participantPopulations
            .map(({ population }) => (/[,;|]/.test(population.name) ? population.id : population.name))
            .join('; '),
    };
}

function activityCells(a: ExportActivity): SlotCells {
    return {
        id: a.id,
        name: a.name,
        activityType: a.activityType.name,
        status: enumLabel(a.status),
        startDate: formatDateForCSV(a.startDate),
        endDate: formatDateForCSV(a.endDate),
        notes: a.notes,
        additionalParticipantCount: a.additionalParticipantCount,
    };
}

/** PUBLIC_BUILDING → "Public building", as the importer's field descriptions spell it. */
function enumLabel(value: string | null | undefined): string {
    if (!value) return '';
    return value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');
}
