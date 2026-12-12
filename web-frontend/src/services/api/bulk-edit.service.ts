import { ApiClient } from './api.client';

export type BulkEntity = 'venues' | 'participants' | 'activities';

export interface VenueBulkChanges {
    name?: string;
    address?: string;
    geographicAreaId?: string;
    venueType?: 'PUBLIC_BUILDING' | 'PRIVATE_RESIDENCE' | null;
}

export interface ParticipantBulkChanges {
    name?: string;
    nickname?: string | null;
    email?: string | null;
    phone?: string | null;
    dateOfBirth?: string | null;
    dateOfDeath?: string | null;
    dateOfRegistration?: string | null;
    homeVenueId?: string;
    /** YYYY-MM-DD */
    homeVenueSince?: string;
    /** Corrects the current home venue in place, or sets the first one. */
    currentHomeVenueId?: string;
    addPopulationIds?: string[];
    removePopulationIds?: string[];
}

export interface ActivityBulkChanges {
    name?: string;
    activityTypeId?: string;
    status?: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
    startDate?: string;
    endDate?: string | null;
    venueId?: string;
    /** YYYY-MM-DD */
    venueSince?: string;
    /** Corrects the current venue in place, or sets the first one. */
    currentVenueId?: string;
}

export interface BulkChanges {
    venues: VenueBulkChanges;
    participants: ParticipantBulkChanges;
    activities: ActivityBulkChanges;
}

export interface BulkUpdateResult<T> {
    updated: number;
    items: T[];
}

/**
 * Bulk edits and deletes. Every call is all-or-nothing and confined to the user's geographic
 * permissions and the global geographic filter passed as geographicAreaId.
 */
export class BulkEditService {
    static update<E extends BulkEntity, T>(
        entity: E,
        ids: string[],
        changes: BulkChanges[E],
        options: { versions?: Record<string, number>; geographicAreaId?: string | null } = {}
    ): Promise<BulkUpdateResult<T>> {
        return ApiClient.patch<BulkUpdateResult<T>>(`/${entity}/bulk`, {
            ids,
            changes,
            versions: options.versions,
            geographicAreaId: options.geographicAreaId ?? null,
        });
    }

    static remove(entity: BulkEntity, ids: string[], geographicAreaId?: string | null): Promise<{ deleted: number }> {
        return ApiClient.post<{ deleted: number }>(`/${entity}/bulk-delete`, { ids, geographicAreaId: geographicAreaId ?? null });
    }
}
