import type { Venue } from '../../types';
import { ApiClient } from './api.client';
import { appendFilterParams } from '../../utils/column-filters';
import { appendSortParams, type ListSort } from '../../utils/list-sort.utils';

interface CreateVenueData {
    name: string;
    address: string;
    geographicAreaId: string;
    latitude?: number | null;
    longitude?: number | null;
    venueType?: 'PUBLIC_BUILDING' | 'PRIVATE_RESIDENCE' | null;
}

interface UpdateVenueData extends Partial<CreateVenueData> {
    version?: number;
}

/** An activity or participant at a venue, and since when (YYYY-MM-DD; null: from the beginning). */
export interface VenueOccupant {
    id: string;
    name: string;
    since: string | null;
}

/** What moving everyone out of a venue on a date does. */
export interface VenueMovePlan {
    effectiveFrom: string;
    activities: VenueOccupant[];
    participants: VenueOccupant[];
    /** Activities that ended or were cancelled, and participants who died, before the date. */
    staying: { activities: VenueOccupant[]; participants: VenueOccupant[] };
    /** The earliest date the move may take effect, if any limit applies. */
    earliestEffectiveFrom: string | null;
}

export interface PaginatedResponse<T> {
    data: T[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
}

export interface FlexibleQueryOptions {
    page?: number;
    limit?: number;
    geographicAreaId?: string | null;
    filter?: Record<string, any>;
    fields?: string[];
    sort?: ListSort;
}

export class VenueService {
    /**
     * Get venues with flexible filtering and customizable attribute selection
     */
    static async getVenuesFlexible(options: FlexibleQueryOptions): Promise<PaginatedResponse<Venue>> {
        const params = new URLSearchParams();

        // Add pagination params
        if (options.page) params.append('page', options.page.toString());
        if (options.limit) params.append('limit', options.limit.toString());

        // Add geographicAreaId as first-class parameter (not in filter[])
        if (options.geographicAreaId) params.append('geographicAreaId', options.geographicAreaId);

        // Add flexible filter params using filter[fieldName]=value syntax
        appendFilterParams(params, options.filter);

        appendSortParams(params, options.sort);

        // Add fields param
        if (options.fields && options.fields.length > 0) {
            params.append('fields', options.fields.join(','));
        }

        const query = params.toString();
        return ApiClient.get<PaginatedResponse<Venue>>(`/venues${query ? `?${query}` : ''}`);
    }

    static async getVenues(page?: number, limit?: number, geographicAreaId?: string | null): Promise<PaginatedResponse<Venue>> {
        // Delegate to flexible method for backward compatibility
        return this.getVenuesFlexible({ page, limit, geographicAreaId });
    }

  static async getVenue(id: string): Promise<Venue> {
    return ApiClient.get<Venue>(`/venues/${id}`);
  }

    static async getVenueById(id: string): Promise<Venue> {
        return ApiClient.get<Venue>(`/venues/${id}`);
    }

    static async createVenue(data: CreateVenueData): Promise<Venue> {
        return ApiClient.post<Venue>('/venues', data);
    }

    static async updateVenue(id: string, data: UpdateVenueData): Promise<Venue> {
        return ApiClient.put<Venue>(`/venues/${id}`, data);
    }

    static async deleteVenue(id: string): Promise<void> {
        return ApiClient.delete<void>(`/venues/${id}`);
    }

    static async getVenueActivities(id: string): Promise<any[]> {
        return ApiClient.get<any[]>(`/venues/${id}/activities`);
    }

    static async getVenueParticipants(id: string): Promise<any[]> {
        return ApiClient.get<any[]>(`/venues/${id}/participants`);
    }

    /** Who moving everyone out of the venue on `effectiveFrom` (YYYY-MM-DD) would move, and who would stay. */
    static async getMovePreview(id: string, effectiveFrom: string): Promise<VenueMovePlan> {
        return ApiClient.get<VenueMovePlan>(`/venues/${id}/move-preview?effectiveFrom=${encodeURIComponent(effectiveFrom)}`);
    }

    /** Move the activities held at the venue, and the participants living there, to another venue from `effectiveFrom`. */
    static async moveOccupants(id: string, destinationVenueId: string, effectiveFrom: string): Promise<VenueMovePlan> {
        return ApiClient.post<VenueMovePlan>(`/venues/${id}/move`, { destinationVenueId, effectiveFrom });
    }

    static async exportVenues(geographicAreaId?: string | null): Promise<void> {
        const params = new URLSearchParams();
        if (geographicAreaId) params.append('geographicAreaId', geographicAreaId);
        const query = params.toString();

        const response = await fetch(`${ApiClient.getBaseURL()}/venues/export${query ? `?${query}` : ''}`, {
            method: 'GET',
            headers: ApiClient.getAuthHeaders(),
        });

        if (!response.ok) {
            throw new Error('Failed to export venues');
        }

        const blob = await response.blob();
        const { downloadBlob } = await import('../../utils/csv.utils');
        const filename = `venues-${new Date().toISOString().split('T')[0]}.csv`;
        downloadBlob(blob, filename);
    }
}
