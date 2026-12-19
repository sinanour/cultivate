import { ActivityStatus, PrismaClient } from '@prisma/client';
import { AppError, ValidationError } from '../types/errors.types';
import {
    currentActivityVenues,
    currentParticipantVenues,
    Db,
    GeographicScope,
} from './geographic-scope.service';
import { setVenueFrom } from './venue-history';

/** An activity or participant at the venue, and since when it has been there (null: from the beginning). */
export interface VenueOccupant {
    id: string;
    name: string;
    since: string | null;
}

/** An activity at the venue, with what decides whether it can be completed on the date of the move. */
export interface VenueActivityOccupant extends VenueOccupant {
    status: ActivityStatus;
    startDate: string;
    endDate: string | null;
}

/** What moving everyone out of a venue on a given date would do. */
export interface VenueMovePlan {
    effectiveFrom: string;
    /** Those that may move: the venue is their current one, and they are still there on the date. */
    activities: VenueActivityOccupant[];
    participants: VenueOccupant[];
    /** Those that stay: activities that ended or were cancelled before the date, participants who died before it. */
    staying: { activities: VenueActivityOccupant[]; participants: VenueOccupant[] };
    /**
     * The earliest date the move may take effect if everyone moves: the day after the latest date any of them came
     * to the venue, as a move dated earlier would not change where they are now. Null when anything goes.
     */
    earliestEffectiveFrom: string | null;
}

/**
 * What to do with an activity held at the venue: carry it over to the new venue, or end it on the date of the move by
 * completing or cancelling it. Either sets its end date to the date of the move.
 */
export type VenueActivityAction = 'move' | 'complete' | 'cancel';

export interface VenueMoveRequest {
    destinationVenueId: string;
    effectiveFrom: string;
    /** What to do with each activity; an activity left out stays as it is. Omitted: every activity moves. */
    activities?: Array<{ id: string; action: VenueActivityAction }>;
    /** The participants who move; the others stay. Omitted: everyone moves. */
    participantIds?: string[];
}

export interface VenueMoveResult {
    destinationVenueId: string;
    effectiveFrom: string;
    moved: { activities: VenueOccupant[]; participants: VenueOccupant[] };
    completed: VenueOccupant[];
    cancelled: VenueOccupant[];
}

const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 60_000 };
const DAY_MS = 24 * 60 * 60 * 1000;

/** A calendar date as stored in the history tables: midnight UTC. */
const toDay = (date: string): Date => new Date(`${date.slice(0, 10)}T00:00:00.000Z`);
const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * Moves everything at a venue to another one, as when a family moves house: each activity held there and each
 * participant living there gets a history record at the new venue from the given date. Earlier history stays.
 *
 * Only records whose current venue is the source move; those that were there once but have moved on since are
 * left alone. Both venues must be in the user's geographic scope.
 */
export class VenueMoveService {
    constructor(private prisma: PrismaClient) { }

    async preview(sourceVenueId: string, effectiveFrom: string, scope: GeographicScope): Promise<VenueMovePlan> {
        await assertVenueInScope(this.prisma, sourceVenueId, scope);
        return plan(this.prisma, sourceVenueId, toDay(effectiveFrom));
    }

    async move(sourceVenueId: string, request: VenueMoveRequest, scope: GeographicScope): Promise<VenueMoveResult> {
        const { destinationVenueId, effectiveFrom } = request;
        if (sourceVenueId === destinationVenueId) {
            throw new ValidationError('Choose a venue other than the current one to move to');
        }
        const date = toDay(effectiveFrom);
        return this.prisma.$transaction(async (tx) => {
            await assertVenueInScope(tx, sourceVenueId, scope);
            await assertVenueInScope(tx, destinationVenueId, scope, 'destination');

            const current = await plan(tx, sourceVenueId, date);
            const actions = request.activities ?? current.activities.map((a) => ({ id: a.id, action: 'move' as const }));
            const participantIds = request.participantIds ?? current.participants.map((p) => p.id);
            const activities = pick(current.activities, actions.map((a) => a.id), 'activity');
            const participants = pick(current.participants, participantIds, 'participant');
            const actionOf = new Map(actions.map((a) => [a.id, a.action]));
            const of = (action: VenueActivityAction) => activities.filter((a) => actionOf.get(a.id) === action);

            const moving = [...of('move'), ...participants];
            const late = moving.filter((o) => o.since && toDay(o.since) >= date);
            if (late.length > 0) {
                const earliest = isoDay(new Date(Math.max(...late.map((o) => toDay(o.since!).getTime())) + DAY_MS));
                throw new ValidationError(
                    `The move must take effect on or after ${earliest}, as ${describe(late.map((o) => o.name))} only came to this venue on or after ${isoDay(date)}. Nothing was moved.`,
                    { earliestEffectiveFrom: earliest, ids: late.map((o) => o.id) }
                );
            }
            const notStarted = of('complete').filter((a) => toDay(a.startDate) > date);
            if (notStarted.length > 0) {
                throw new ValidationError(
                    `${describe(notStarted.map((a) => a.name))} only ${notStarted.length === 1 ? 'starts' : 'start'} after ${isoDay(date)}, so ${notStarted.length === 1 ? 'it' : 'they'} cannot be completed then. Cancel ${notStarted.length === 1 ? 'it' : 'them'} instead. Nothing was changed.`,
                    { ids: notStarted.map((a) => a.id) }
                );
            }

            for (const activity of of('move')) await setVenueFrom(tx, 'activity', activity.id, destinationVenueId, date);
            for (const participant of participants) await setVenueFrom(tx, 'participant', participant.id, destinationVenueId, date);
            for (const activity of of('complete')) {
                await tx.activity.update({ where: { id: activity.id }, data: { status: 'COMPLETED', endDate: date, version: { increment: 1 } } });
            }
            for (const activity of of('cancel')) {
                // It ends on the date of the move. One that has not started yet starts then too, so it does not end before it starts.
                const startDate = toDay(activity.startDate) > date ? date : undefined;
                await tx.activity.update({ where: { id: activity.id }, data: { status: 'CANCELLED', startDate, endDate: date, version: { increment: 1 } } });
            }

            const brief = ({ id, name, since }: VenueOccupant): VenueOccupant => ({ id, name, since });
            return {
                destinationVenueId,
                effectiveFrom: isoDay(date),
                moved: { activities: of('move').map(brief), participants: participants.map(brief) },
                completed: of('complete').map(brief),
                cancelled: of('cancel').map(brief),
            };
        }, TRANSACTION_OPTIONS);
    }
}

// ------------------------------------------------------------------ helpers

async function plan(db: Db, venueId: string, date: Date): Promise<VenueMovePlan> {
    const [activityLinks, participantLinks] = await Promise.all([
        db.activityVenueHistory.findMany({ where: { venueId }, select: { activityId: true }, distinct: ['activityId'] }),
        db.participantAddressHistory.findMany({ where: { venueId }, select: { participantId: true }, distinct: ['participantId'] }),
    ]);
    const [activityVenues, participantVenues] = await Promise.all([
        currentActivityVenues(db, activityLinks.map((l) => l.activityId)),
        currentParticipantVenues(db, participantLinks.map((l) => l.participantId)),
    ]);
    const here = (venues: Map<string, { venueId: string; effectiveFrom: Date | null } | null>) =>
        [...venues].flatMap(([id, current]) => (current?.venueId === venueId ? [[id, current.effectiveFrom] as const] : []));
    const activitiesHere = new Map(here(activityVenues));
    const participantsHere = new Map(here(participantVenues));

    const [activities, participants] = await Promise.all([
        db.activity.findMany({
            where: { id: { in: [...activitiesHere.keys()] } },
            select: { id: true, name: true, status: true, startDate: true, endDate: true },
            orderBy: { name: 'asc' },
        }),
        db.participant.findMany({
            where: { id: { in: [...participantsHere.keys()] } },
            select: { id: true, name: true, dateOfDeath: true },
            orderBy: { name: 'asc' },
        }),
    ]);

    const result: VenueMovePlan = {
        effectiveFrom: isoDay(date),
        activities: [],
        participants: [],
        staying: { activities: [], participants: [] },
        earliestEffectiveFrom: null,
    };
    let latestSince: Date | null = null;
    const note = (since: Date | null) => {
        if (since && (!latestSince || since > latestSince)) latestSince = since;
    };

    for (const activity of activities) {
        const since = activitiesHere.get(activity.id) ?? null;
        const occupant: VenueActivityOccupant = {
            id: activity.id,
            name: activity.name,
            since: since && isoDay(since),
            status: activity.status,
            startDate: isoDay(activity.startDate),
            endDate: activity.endDate && isoDay(activity.endDate),
        };
        // An activity without an end date has ended if it was completed; when, we cannot tell.
        const ended = activity.endDate ? activity.endDate < date : activity.status === 'COMPLETED';
        if (ended || activity.status === 'CANCELLED') {
            result.staying.activities.push(occupant);
        } else {
            result.activities.push(occupant);
            note(since);
        }
    }
    for (const participant of participants) {
        const since = participantsHere.get(participant.id) ?? null;
        const occupant: VenueOccupant = { id: participant.id, name: participant.name, since: since && isoDay(since) };
        if (participant.dateOfDeath !== null && participant.dateOfDeath < date) {
            result.staying.participants.push(occupant);
        } else {
            result.participants.push(occupant);
            note(since);
        }
    }
    if (latestSince) result.earliestEffectiveFrom = isoDay(new Date((latestSince as Date).getTime() + DAY_MS));
    return result;
}

async function assertVenueInScope(db: Db, venueId: string, scope: GeographicScope, which: 'source' | 'destination' = 'source'): Promise<void> {
    const venue = await db.venue.findUnique({ where: { id: venueId }, select: { geographicAreaId: true } });
    if (!venue) {
        if (which === 'source') throw new AppError('NOT_FOUND', 'Venue not found', 404);
        throw new ValidationError('The venue to move to was not found');
    }
    if (!scope.includesArea(venue.geographicAreaId)) {
        throw new AppError(
            'GEOGRAPHIC_AUTHORIZATION_DENIED',
            which === 'source' ? 'You do not have permission to move out of this venue' : 'You do not have permission to move to this venue',
            403
        );
    }
}

/**
 * The requested records among those at the venue. Any other means the page is out of date (someone moved, or an
 * activity ended, since it loaded), so nothing is changed rather than acting on what the user did not see.
 */
function pick<T extends VenueOccupant>(here: T[], ids: string[], entity: 'activity' | 'participant'): T[] {
    const byId = new Map(here.map((o) => [o.id, o]));
    const missing = [...new Set(ids)].filter((id) => !byId.has(id));
    if (missing.length > 0) {
        throw new AppError(
            'CONFLICT',
            `${missing.length === 1 ? `One ${entity} is` : `${missing.length} ${entity === 'activity' ? 'activities are' : 'participants are'}`} no longer at this venue, so nothing was changed. Close this dialog and try again.`,
            409,
            { ids: missing }
        );
    }
    return [...new Set(ids)].map((id) => byId.get(id)!);
}

function describe(names: string[]): string {
    if (names.length === 1) return `“${names[0]}”`;
    const shown = names.slice(0, 3).map((n) => `“${n}”`).join(', ');
    return `${names.length} of them (${shown}${names.length > 3 ? ', …' : ''})`;
}
