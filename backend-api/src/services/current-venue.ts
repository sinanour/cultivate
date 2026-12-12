import type { Prisma } from '@prisma/client';
import { Db, inChunks, pickCurrentHistory } from './geographic-scope.service';

export type VenueWithArea = Prisma.VenueGetPayload<{ include: { geographicArea: true } }>;

/** `currentVenue` is where an activity takes place, or a participant lives, right now; null if nowhere. */
export type WithCurrentVenue<T> = T & { currentVenue: VenueWithArea | null };

const historySelect = { effectiveFrom: true, venue: { include: { geographicArea: true } } } as const;

/**
 * Adds `currentVenue` to participants or activities. The records must be ones the user may see, which depends on
 * their current venue's area, so the venue itself needs no further check.
 */
export async function attachCurrentVenues<T extends { id: string }>(
    db: Db,
    kind: 'participant' | 'activity',
    records: T[]
): Promise<WithCurrentVenue<T>[]> {
    if (records.length === 0) return [];

    const history = await inChunks(records.map((r) => r.id), async (ids) =>
        kind === 'participant'
            ? (await db.participantAddressHistory.findMany({
                where: { participantId: { in: ids } },
                select: { participantId: true, ...historySelect },
            })).map(({ participantId, ...h }) => ({ ownerId: participantId, ...h }))
            : (await db.activityVenueHistory.findMany({
                where: { activityId: { in: ids } },
                select: { activityId: true, ...historySelect },
            })).map(({ activityId, ...h }) => ({ ownerId: activityId, ...h }))
    );

    const byOwner = new Map<string, typeof history>();
    for (const entry of history) {
        const entries = byOwner.get(entry.ownerId);
        if (entries) entries.push(entry);
        else byOwner.set(entry.ownerId, [entry]);
    }
    return records.map((record) => ({
        ...record,
        currentVenue: pickCurrentHistory(byOwner.get(record.id) ?? [])?.venue ?? null,
    }));
}
