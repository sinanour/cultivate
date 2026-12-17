import { PrismaClient } from '@prisma/client';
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

/** What moving everyone out of a venue on a given date would do. */
export interface VenueMovePlan {
    effectiveFrom: string;
    /** Those that move: the venue is their current one, and they are still there on the date. */
    activities: VenueOccupant[];
    participants: VenueOccupant[];
    /** Those that stay: activities that ended or were cancelled before the date, participants who died before it. */
    staying: { activities: VenueOccupant[]; participants: VenueOccupant[] };
    /**
     * The earliest date the move may take effect: the day after the latest date any of those moving came to the
     * venue, as a move dated earlier would not change where they are now. Null when anything goes.
     */
    earliestEffectiveFrom: string | null;
}

export interface VenueMoveResult extends VenueMovePlan {
    destinationVenueId: string;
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

    async move(
        sourceVenueId: string,
        destinationVenueId: string,
        effectiveFrom: string,
        scope: GeographicScope
    ): Promise<VenueMoveResult> {
        if (sourceVenueId === destinationVenueId) {
            throw new ValidationError('Choose a venue other than the current one to move to');
        }
        const date = toDay(effectiveFrom);
        return this.prisma.$transaction(async (tx) => {
            await assertVenueInScope(tx, sourceVenueId, scope);
            await assertVenueInScope(tx, destinationVenueId, scope, 'destination');

            const result = await plan(tx, sourceVenueId, date);
            if (result.earliestEffectiveFrom && date < toDay(result.earliestEffectiveFrom)) {
                const late = [...result.activities, ...result.participants].filter((o) => o.since && toDay(o.since) >= date);
                throw new ValidationError(
                    `The move must take effect on or after ${result.earliestEffectiveFrom}, as ${describe(late.map((o) => o.name))} only came to this venue on or after ${effectiveFrom.slice(0, 10)}. Nothing was moved.`,
                    { earliestEffectiveFrom: result.earliestEffectiveFrom, ids: late.map((o) => o.id) }
                );
            }

            for (const activity of result.activities) {
                await setVenueFrom(tx, 'activity', activity.id, destinationVenueId, date);
            }
            for (const participant of result.participants) {
                await setVenueFrom(tx, 'participant', participant.id, destinationVenueId, date);
            }
            return { ...result, destinationVenueId };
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
            select: { id: true, name: true, status: true, endDate: true },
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
    const sort = (moving: boolean, list: 'activities' | 'participants', record: { id: string; name: string }, since: Date | null) => {
        const occupant = { id: record.id, name: record.name, since: since && isoDay(since) };
        if (!moving) {
            result.staying[list].push(occupant);
            return;
        }
        result[list].push(occupant);
        if (since && (!latestSince || since > latestSince)) latestSince = since;
    };

    for (const activity of activities) {
        // An activity without an end date has ended if it was completed; when, we cannot tell.
        const ended = activity.endDate ? activity.endDate < date : activity.status === 'COMPLETED';
        sort(!ended && activity.status !== 'CANCELLED', 'activities', activity, activitiesHere.get(activity.id) ?? null);
    }
    for (const participant of participants) {
        const died = participant.dateOfDeath !== null && participant.dateOfDeath < date;
        sort(!died, 'participants', participant, participantsHere.get(participant.id) ?? null);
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

function describe(names: string[]): string {
    if (names.length === 1) return `“${names[0]}”`;
    const shown = names.slice(0, 3).map((n) => `“${n}”`).join(', ');
    return `${names.length} of those moving (${shown}${names.length > 3 ? ', …' : ''})`;
}
