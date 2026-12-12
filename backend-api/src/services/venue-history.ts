import { Db, pickCurrentHistory } from './geographic-scope.service';

/**
 * Record that a participant lives at, or an activity takes place at, `venueId` from `effectiveFrom` on
 * (null = from the beginning). A history record with the same effectiveFrom is re-pointed rather than
 * duplicated, since (owner, effectiveFrom) is unique.
 */
export async function setVenueFrom(
    db: Db,
    kind: 'participant' | 'activity',
    ownerId: string,
    venueId: string,
    effectiveFrom: Date | null
): Promise<void> {
    if (kind === 'participant') {
        const same = await db.participantAddressHistory.findFirst({ where: { participantId: ownerId, effectiveFrom } });
        if (same) {
            if (same.venueId !== venueId) {
                await db.participantAddressHistory.update({ where: { id: same.id }, data: { venueId } });
            }
            return;
        }
        await db.participantAddressHistory.create({ data: { participantId: ownerId, venueId, effectiveFrom } });
        return;
    }
    const same = await db.activityVenueHistory.findFirst({ where: { activityId: ownerId, effectiveFrom } });
    if (same) {
        if (same.venueId !== venueId) {
            await db.activityVenueHistory.update({ where: { id: same.id }, data: { venueId } });
        }
        return;
    }
    await db.activityVenueHistory.create({ data: { activityId: ownerId, venueId, effectiveFrom } });
}

/**
 * Correct where a participant lives, or an activity takes place, now: the current history record keeps its date but
 * gets `venueId`. Without any history, the venue is recorded as being so from the beginning.
 */
export async function setCurrentVenue(db: Db, kind: 'participant' | 'activity', ownerId: string, venueId: string): Promise<void> {
    const select = { effectiveFrom: true } as const;
    const history =
        kind === 'participant'
            ? await db.participantAddressHistory.findMany({ where: { participantId: ownerId }, select })
            : await db.activityVenueHistory.findMany({ where: { activityId: ownerId }, select });
    await setVenueFrom(db, kind, ownerId, venueId, pickCurrentHistory(history)?.effectiveFrom ?? null);
}
