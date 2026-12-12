import { Prisma, PrismaClient } from '@prisma/client';
import { AppError, ValidationError } from '../types/errors.types';
import { lifeDatesError, transformParticipantResponses } from '../utils/participant.utils';
import type {
    ActivityBulkUpdate,
    BulkDelete,
    ParticipantBulkUpdate,
    VenueBulkUpdate,
} from '../utils/bulk-edit.schemas';
import {
    currentActivityVenues,
    currentParticipantVenues,
    Db,
    GeographicScope,
} from './geographic-scope.service';
import { attachCurrentVenues } from './current-venue';
import { setCurrentVenue, setVenueFrom } from './venue-history';

export interface BulkUpdateResult<T> {
    updated: number;
    items: T[];
}

export interface BulkDeleteResult {
    deleted: number;
}

/** Bulk edits touch at most a few hundred rows, but each row is a few statements. */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 60_000 };

const toDate = (value: string | null | undefined): Date | null | undefined =>
    value === undefined ? undefined : value === null ? null : new Date(value);

const unique = (ids: string[]) => [...new Set(ids)];

/**
 * Bulk edits and deletes of venues, participants and activities.
 *
 * Every call is all-or-nothing (one transaction) and is confined to the request's geographic scope:
 * records outside it are reported as not found, and changes may not move a record out of it.
 * Each record's version is checked and incremented, so concurrent edits are detected.
 */
export class BulkEditService {
    constructor(private prisma: PrismaClient) { }

    // ---------------------------------------------------------------- venues

    async updateVenues(request: VenueBulkUpdate, scope: GeographicScope): Promise<BulkUpdateResult<unknown>> {
        const ids = unique(request.ids);
        const { changes } = request;
        return this.prisma.$transaction(async (tx) => {
            const venues = await tx.venue.findMany({ where: { id: { in: ids } }, select: { id: true, version: true, geographicAreaId: true } });
            assertAllFound(ids, venues.filter((v) => scope.includesArea(v.geographicAreaId)), 'venue');
            assertVersions(venues, request.versions);

            if (changes.geographicAreaId !== undefined) {
                await assertAreaInScope(tx, changes.geographicAreaId, scope, 'move venues to this geographic area');
            }

            await updateVersioned(venues, (v) =>
                tx.venue.updateMany({ where: { id: v.id, version: v.version }, data: { ...changes, version: { increment: 1 } } })
            );
            const items = await tx.venue.findMany({ where: { id: { in: ids } }, include: { geographicArea: true } });
            return { updated: items.length, items };
        }, TRANSACTION_OPTIONS);
    }

    async deleteVenues(request: BulkDelete, scope: GeographicScope): Promise<BulkDeleteResult> {
        const ids = unique(request.ids);
        return this.prisma.$transaction(async (tx) => {
            const venues = await tx.venue.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, geographicAreaId: true } });
            assertAllFound(ids, venues.filter((v) => scope.includesArea(v.geographicAreaId)), 'venue');

            const [activityRefs, participantRefs] = await Promise.all([
                tx.activityVenueHistory.groupBy({ by: ['venueId'], where: { venueId: { in: ids } }, _count: true }),
                tx.participantAddressHistory.groupBy({ by: ['venueId'], where: { venueId: { in: ids } }, _count: true }),
            ]);
            const referenced = new Set([...activityRefs, ...participantRefs].map((r) => r.venueId));
            if (referenced.size > 0) {
                const names = venues.filter((v) => referenced.has(v.id)).map((v) => v.name);
                throw new AppError(
                    'REFERENCED_ENTITY',
                    `${names.length === 1 ? `“${names[0]}” is` : `${names.length} venues are`} still used as a home or activity venue, so nothing was deleted. Move those participants and activities first.`,
                    422,
                    { ids: [...referenced], names }
                );
            }

            const { count } = await tx.venue.deleteMany({ where: { id: { in: ids } } });
            return { deleted: count };
        }, TRANSACTION_OPTIONS);
    }

    // ---------------------------------------------------------- participants

    async updateParticipants(request: ParticipantBulkUpdate, scope: GeographicScope): Promise<BulkUpdateResult<unknown>> {
        const ids = unique(request.ids);
        const { homeVenueId, homeVenueSince, currentHomeVenueId, addPopulationIds, removePopulationIds, dateOfBirth, dateOfDeath, dateOfRegistration, ...scalars } =
            request.changes;
        const newBirth = toDate(dateOfBirth);
        const newDeath = toDate(dateOfDeath);
        return this.prisma.$transaction(async (tx) => {
            const participants = await tx.participant.findMany({
                where: { id: { in: ids } },
                select: { id: true, name: true, version: true, dateOfBirth: true, dateOfDeath: true },
            });
            const current = await currentParticipantVenues(tx, participants.map((p) => p.id));
            assertAllFound(ids, participants.filter((p) => scope.includesCurrentVenue(current.get(p.id))), 'participant');
            assertVersions(participants, request.versions);

            if (newBirth || newDeath) {
                for (const p of participants) {
                    const error = lifeDatesError(
                        newBirth === undefined ? p.dateOfBirth : newBirth,
                        newDeath === undefined ? p.dateOfDeath : newDeath
                    );
                    if (error) throw new ValidationError(participants.length === 1 ? error : `${p.name}: ${error}`, { ids: [p.id] });
                }
            }
            if (scalars.email) {
                const duplicate = await tx.participant.findFirst({
                    where: { email: { equals: scalars.email, mode: 'insensitive' }, id: { notIn: ids } },
                    select: { id: true },
                });
                if (duplicate) throw new ValidationError('Another participant already has this email address');
            }
            if (homeVenueId) {
                await assertVenueInScope(tx, homeVenueId, scope, 'move participants to this venue');
            }
            if (currentHomeVenueId) {
                await assertVenueInScope(tx, currentHomeVenueId, scope, 'move participants to this venue');
            }
            for (const populationIds of [addPopulationIds, removePopulationIds]) {
                if (populationIds?.length) await assertAllExist(tx, 'population', populationIds);
            }

            await updateVersioned(participants, (p) =>
                tx.participant.updateMany({
                    where: { id: p.id, version: p.version },
                    data: {
                        ...scalars,
                        dateOfBirth: newBirth,
                        dateOfDeath: newDeath,
                        dateOfRegistration: toDate(dateOfRegistration),
                        version: { increment: 1 },
                    },
                })
            );

            if (homeVenueId) {
                const effectiveFrom = homeVenueSince ? new Date(homeVenueSince) : new Date();
                for (const p of participants) {
                    if (current.get(p.id)?.venueId !== homeVenueId) {
                        await setVenueFrom(tx, 'participant', p.id, homeVenueId, effectiveFrom);
                    }
                }
            }
            if (currentHomeVenueId) {
                for (const p of participants) await setCurrentVenue(tx, 'participant', p.id, currentHomeVenueId);
            }
            if (addPopulationIds?.length) {
                await tx.participantPopulation.createMany({
                    data: ids.flatMap((participantId) => addPopulationIds.map((populationId) => ({ participantId, populationId }))),
                    skipDuplicates: true,
                });
            }
            if (removePopulationIds?.length) {
                await tx.participantPopulation.deleteMany({
                    where: { participantId: { in: ids }, populationId: { in: removePopulationIds } },
                });
            }

            const items = await tx.participant.findMany({
                where: { id: { in: ids } },
                include: { participantPopulations: { include: { population: true } } },
            });
            return {
                updated: items.length,
                items: await attachCurrentVenues(tx, 'participant', transformParticipantResponses(items)),
            };
        }, TRANSACTION_OPTIONS);
    }

    async deleteParticipants(request: BulkDelete, scope: GeographicScope): Promise<BulkDeleteResult> {
        const ids = unique(request.ids);
        return this.prisma.$transaction(async (tx) => {
            const participants = await tx.participant.findMany({ where: { id: { in: ids } }, select: { id: true } });
            const current = await currentParticipantVenues(tx, participants.map((p) => p.id));
            assertAllFound(ids, participants.filter((p) => scope.includesCurrentVenue(current.get(p.id))), 'participant');
            // Address history, population memberships and participation periods cascade.
            const { count } = await tx.participant.deleteMany({ where: { id: { in: ids } } });
            return { deleted: count };
        }, TRANSACTION_OPTIONS);
    }

    // ------------------------------------------------------------ activities

    async updateActivities(request: ActivityBulkUpdate, scope: GeographicScope): Promise<BulkUpdateResult<unknown>> {
        const ids = unique(request.ids);
        const { venueId, venueSince, currentVenueId, startDate, endDate, ...scalars } = request.changes;
        const newStart = toDate(startDate);
        const newEnd = toDate(endDate);
        return this.prisma.$transaction(async (tx) => {
            const activities = await tx.activity.findMany({
                where: { id: { in: ids } },
                select: { id: true, name: true, version: true, startDate: true, endDate: true },
            });
            const current = await currentActivityVenues(tx, activities.map((a) => a.id));
            assertAllFound(ids, activities.filter((a) => scope.includesCurrentVenue(current.get(a.id))), 'activity');
            assertVersions(activities, request.versions);

            const inverted = activities.filter((a) => {
                const start = newStart ?? a.startDate;
                const end = newEnd === undefined ? a.endDate : newEnd;
                return end !== null && end < start;
            });
            if (inverted.length > 0) {
                throw new ValidationError(
                    `The end date would be before the start date for ${describe(inverted.map((a) => a.name), 'activity', 'activities')}`,
                    { ids: inverted.map((a) => a.id) }
                );
            }
            if (scalars.activityTypeId) await assertAllExist(tx, 'activityType', [scalars.activityTypeId]);
            if (venueId) await assertVenueInScope(tx, venueId, scope, 'move activities to this venue');
            if (currentVenueId) await assertVenueInScope(tx, currentVenueId, scope, 'move activities to this venue');

            await updateVersioned(activities, (a) =>
                tx.activity.updateMany({
                    where: { id: a.id, version: a.version },
                    data: { ...scalars, startDate: newStart ?? undefined, endDate: newEnd, version: { increment: 1 } },
                })
            );

            if (venueId) {
                const effectiveFrom = venueSince ? new Date(venueSince) : new Date();
                for (const a of activities) {
                    if (current.get(a.id)?.venueId !== venueId) {
                        await setVenueFrom(tx, 'activity', a.id, venueId, effectiveFrom);
                    }
                }
            }

            if (currentVenueId) {
                for (const a of activities) await setCurrentVenue(tx, 'activity', a.id, currentVenueId);
            }

            const items = await tx.activity.findMany({ where: { id: { in: ids } }, include: { activityType: true } });
            const withComputed = items.map((a) => ({ ...a, isOngoing: a.endDate === null }));
            return { updated: items.length, items: await attachCurrentVenues(tx, 'activity', withComputed) };
        }, TRANSACTION_OPTIONS);
    }

    async deleteActivities(request: BulkDelete, scope: GeographicScope): Promise<BulkDeleteResult> {
        const ids = unique(request.ids);
        return this.prisma.$transaction(async (tx) => {
            const activities = await tx.activity.findMany({ where: { id: { in: ids } }, select: { id: true } });
            const current = await currentActivityVenues(tx, activities.map((a) => a.id));
            assertAllFound(ids, activities.filter((a) => scope.includesCurrentVenue(current.get(a.id))), 'activity');
            // Venue history and participation periods cascade.
            const { count } = await tx.activity.deleteMany({ where: { id: { in: ids } } });
            return { deleted: count };
        }, TRANSACTION_OPTIONS);
    }
}

// ------------------------------------------------------------------ helpers

const PLURAL: Record<string, string> = { venue: 'venues', participant: 'participants', activity: 'activities' };

function describe(names: string[], singular: string, plural: string): string {
    if (names.length === 1) return `${singular} “${names[0]}”`;
    const shown = names.slice(0, 3).map((n) => `“${n}”`).join(', ');
    return `${names.length} ${plural} (${shown}${names.length > 3 ? ', …' : ''})`;
}

/**
 * Every requested ID must be among `visible`. Missing and out-of-scope records are reported alike, so the
 * response does not reveal records the user may not see.
 */
function assertAllFound(ids: string[], visible: Array<{ id: string }>, entity: string): void {
    const found = new Set(visible.map((r) => r.id));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length > 0) {
        throw new AppError(
            'NOT_FOUND',
            `${missing.length === 1 ? `One ${entity} was` : `${missing.length} ${PLURAL[entity]} were`} not found in your geographic area, so nothing was changed. Refresh the list and try again.`,
            404,
            { ids: missing }
        );
    }
}

function assertVersions(records: Array<{ id: string; version: number }>, versions?: Record<string, number>): void {
    if (!versions) return;
    const stale = records.filter((r) => versions[r.id] !== undefined && versions[r.id] !== r.version).map((r) => r.id);
    if (stale.length > 0) throw versionConflict(stale);
}

function versionConflict(ids: string[]): AppError {
    return new AppError(
        'VERSION_CONFLICT',
        `${ids.length === 1 ? 'A record was' : `${ids.length} records were`} changed by someone else since you loaded them, so nothing was saved. Refresh and try again.`,
        409,
        { ids }
    );
}

/** Apply a version-checked update to each record; a record changed meanwhile aborts the transaction. */
async function updateVersioned<R extends { id: string }>(
    records: R[],
    update: (record: R) => Promise<{ count: number }>
): Promise<void> {
    const stale: string[] = [];
    for (const record of records) {
        const { count } = await update(record);
        if (count === 0) stale.push(record.id);
    }
    if (stale.length > 0) throw versionConflict(stale);
}

async function assertAreaInScope(db: Db, areaId: string, scope: GeographicScope, action: string): Promise<void> {
    const area = await db.geographicArea.findUnique({ where: { id: areaId }, select: { id: true } });
    if (!area) throw new ValidationError('Geographic area not found');
    if (!scope.includesArea(areaId)) {
        throw new AppError('GEOGRAPHIC_AUTHORIZATION_DENIED', `You do not have permission to ${action}`, 403);
    }
}

async function assertVenueInScope(db: Db, venueId: string, scope: GeographicScope, action: string): Promise<void> {
    const venue = await db.venue.findUnique({ where: { id: venueId }, select: { geographicAreaId: true } });
    // An out-of-scope venue is reported as missing, like any other record the user cannot see.
    if (!venue || !scope.includesArea(venue.geographicAreaId)) {
        throw new AppError('GEOGRAPHIC_AUTHORIZATION_DENIED', `You do not have permission to ${action}`, 403);
    }
}

async function assertAllExist(db: Db, model: 'population' | 'activityType', ids: string[]): Promise<void> {
    const delegate = db[model] as unknown as { count(args: { where: Prisma.PopulationWhereInput }): Promise<number> };
    const count = await delegate.count({ where: { id: { in: unique(ids) } } });
    if (count !== unique(ids).length) {
        throw new ValidationError(model === 'population' ? 'Population not found' : 'Activity type not found');
    }
}
