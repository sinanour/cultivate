import { Prisma, PrismaClient } from '@prisma/client';
import { AppError } from '../types/errors.types';
import { GeographicFilteringService } from './geographic-filtering.service';

/** A Prisma client or interactive-transaction client. */
export type Db = Prisma.TransactionClient | PrismaClient;

export interface ScopeAuthorization {
    authorizedAreaIds: string[];
    hasGeographicRestrictions: boolean;
}

/** The venue a participant lives at, or an activity takes place at, right now. */
export interface CurrentVenue {
    venueId: string;
    geographicAreaId: string;
    /** Since when; null means from the beginning. */
    effectiveFrom: Date | null;
}

interface HistoryRecord {
    effectiveFrom: Date | null;
}

/**
 * The "current" record of an address or venue history: the latest non-null effectiveFrom, otherwise the
 * record with a null effectiveFrom. Same rule as ParticipantAddressHistoryRepository.getCurrentAddress.
 */
export function pickCurrentHistory<T extends HistoryRecord>(records: T[]): T | null {
    let latest: T | null = null;
    let initial: T | null = null;
    for (const record of records) {
        if (record.effectiveFrom === null) {
            initial ??= record;
        } else if (!latest || record.effectiveFrom > latest.effectiveFrom!) {
            latest = record;
        }
    }
    return latest ?? initial;
}

/**
 * The geographic areas a request may act on: the global geographic filter (with descendants), intersected
 * with the areas the user has FULL access to. Read-only ancestor areas are never in scope.
 *
 * `areaIds === undefined` means unrestricted: the user has no geographic restrictions and no global filter.
 * When a scope is in force, a participant or activity with no current venue is outside it, matching what the
 * list endpoints return.
 */
export class GeographicScope {
    private constructor(private readonly areaIds: ReadonlySet<string> | undefined) { }

    static unrestricted(): GeographicScope {
        return new GeographicScope(undefined);
    }

    static ofAreas(areaIds: Iterable<string>): GeographicScope {
        return new GeographicScope(new Set(areaIds));
    }

    static async resolve(
        prisma: PrismaClient,
        authorization: ScopeAuthorization,
        globalGeographicAreaId?: string | null
    ): Promise<GeographicScope> {
        try {
            const areaIds = await new GeographicFilteringService(prisma).getEffectiveGeographicAreaIds(
                globalGeographicAreaId ?? undefined,
                authorization.authorizedAreaIds,
                authorization.hasGeographicRestrictions
            );
            return new GeographicScope(areaIds ? new Set(areaIds) : undefined);
        } catch (error) {
            if (error instanceof Error && error.message.startsWith('GEOGRAPHIC_AUTHORIZATION_DENIED')) {
                throw new AppError(
                    'GEOGRAPHIC_AUTHORIZATION_DENIED',
                    'You do not have permission to access this geographic area',
                    403
                );
            }
            throw error;
        }
    }

    get isUnrestricted(): boolean {
        return this.areaIds === undefined;
    }

    /** The in-scope area IDs, or undefined when unrestricted. */
    get areas(): string[] | undefined {
        return this.areaIds ? [...this.areaIds] : undefined;
    }

    includesArea(areaId: string | null | undefined): boolean {
        if (!this.areaIds) return true;
        return !!areaId && this.areaIds.has(areaId);
    }

    /** True when a record whose current venue is `current` is in scope. */
    includesCurrentVenue(current: CurrentVenue | null | undefined): boolean {
        if (!this.areaIds) return true;
        return !!current && this.areaIds.has(current.geographicAreaId);
    }

    /** Prisma filter for venues in scope (empty when unrestricted). */
    venueWhere(): Prisma.VenueWhereInput {
        return this.areaIds ? { geographicAreaId: { in: [...this.areaIds] } } : {};
    }
}

/** Run a query over IDs in chunks, keeping each IN list well under PostgreSQL's bind-parameter limit. */
export async function inChunks<T>(ids: string[], query: (chunk: string[]) => Promise<T[]>, size = 10_000): Promise<T[]> {
    const results: T[] = [];
    for (let i = 0; i < ids.length; i += size) results.push(...(await query(ids.slice(i, i + size))));
    return results;
}

/** Current home venue of each participant (null when they have no address history). */
export async function currentParticipantVenues(db: Db, participantIds: string[]): Promise<Map<string, CurrentVenue | null>> {
    const records = await inChunks(participantIds, (ids) =>
        db.participantAddressHistory.findMany({
            where: { participantId: { in: ids } },
            select: { participantId: true, effectiveFrom: true, venueId: true, venue: { select: { geographicAreaId: true } } },
        })
    );
    return groupCurrent(participantIds, records, (r) => r.participantId);
}

/** Current venue of each activity (null when they have no venue history). */
export async function currentActivityVenues(db: Db, activityIds: string[]): Promise<Map<string, CurrentVenue | null>> {
    const records = await inChunks(activityIds, (ids) =>
        db.activityVenueHistory.findMany({
            where: { activityId: { in: ids } },
            select: { activityId: true, effectiveFrom: true, venueId: true, venue: { select: { geographicAreaId: true } } },
        })
    );
    return groupCurrent(activityIds, records, (r) => r.activityId);
}

function groupCurrent<R extends HistoryRecord & { venueId: string; venue: { geographicAreaId: string } }>(
    ids: string[],
    records: R[],
    ownerOf: (record: R) => string
): Map<string, CurrentVenue | null> {
    const byOwner = new Map<string, R[]>();
    for (const record of records) {
        const owner = ownerOf(record);
        const list = byOwner.get(owner);
        if (list) list.push(record);
        else byOwner.set(owner, [record]);
    }
    const result = new Map<string, CurrentVenue | null>();
    for (const id of ids) {
        const current = pickCurrentHistory(byOwner.get(id) ?? []);
        result.set(id, current ? { venueId: current.venueId, geographicAreaId: current.venue.geographicAreaId, effectiveFrom: current.effectiveFrom } : null);
    }
    return result;
}
