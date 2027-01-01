import { Prisma, Venue, VenueType } from '@prisma/client';
import { VenueRepository } from '../repositories/venue.repository';
import { GeographicAreaRepository } from '../repositories/geographic-area.repository';
import { GeographicAuthorizationService, AccessLevel } from './geographic-authorization.service';
import { PaginatedResponse, PaginationHelper } from '../utils/pagination';
import { AppError } from '../types/errors.types';
import { buildWhereClause, buildSelectClause, getValidFieldNames, FlexibleFilter } from '../utils/query-builder.util';
import { ListSort } from '../utils/list-sort';
import { columnFiltersOf, FilterValuesScope, suggestFilterValues, VENUE_FILTERS } from '../utils/list-filters';
import { splitOccupancyFilter } from '../utils/venue-occupancy.utils';
import { transformParticipantResponses } from '../utils/participant.utils';
import { GeographicFilteringService } from './geographic-filtering.service';
import { PrismaClient } from '@prisma/client';

export interface CreateVenueInput {
    name: string;
    address: string;
    geographicAreaId: string;
    latitude?: number;
    longitude?: number;
    venueType?: VenueType;
}

export interface UpdateVenueInput {
    name?: string;
    address?: string;
    geographicAreaId?: string;
    latitude?: number | null;
    longitude?: number | null;
    venueType?: VenueType | null;
    version?: number;
}

export interface FlexibleVenueQuery {
    page?: number;
    limit?: number;
    geographicAreaId?: string;
    // Removed legacy search parameter - use filter.name or filter.address instead
    filter?: FlexibleFilter;
    /** The rows that meet the column filters, as parseColumnFilters reads them. */
    columnFilters?: { where?: unknown; columns: string[] };
    fields?: string[];
    sort?: ListSort;
    authorizedAreaIds?: string[];
    hasGeographicRestrictions?: boolean;
}

export class VenueService {
    private geographicFilteringService: GeographicFilteringService;

    constructor(
        private venueRepository: VenueRepository,
        private geographicAreaRepository: GeographicAreaRepository,
        private geographicAuthorizationService: GeographicAuthorizationService,
        private prisma: PrismaClient
    ) {
        this.geographicFilteringService = new GeographicFilteringService(prisma);
    }

    async getAllVenues(
        geographicAreaId?: string,
        authorizedAreaIds: string[] = [],
        hasGeographicRestrictions: boolean = false
    ): Promise<Venue[]> {
        // Removed legacy search parameter - use filter API instead

        // Determine effective geographic area IDs using shared service
        const effectiveAreaIds = await this.geographicFilteringService.getEffectiveGeographicAreaIds(
            geographicAreaId,
            authorizedAreaIds,
            hasGeographicRestrictions
        );

        if (!effectiveAreaIds) {
            // No geographic filter
            return this.venueRepository.findAll();
        }

        // Filter venues by geographic area
        return this.venueRepository.findByGeographicAreaIds(effectiveAreaIds, {});
    }

    /**
     * Get venues with flexible filtering and customizable attribute selection
     */
    async getVenuesFlexible(query: FlexibleVenueQuery): Promise<PaginatedResponse<Venue>> {
        const { page, limit, geographicAreaId, fields, sort, authorizedAreaIds = [], hasGeographicRestrictions = false } = query;
        // Filters on any column, filter[<column>][<operator>]; the rest are the older filters
        const { where: columnWhere, rest: plainFilters } = columnFiltersOf(query.filter, query.columnFilters, VENUE_FILTERS);
        // The venues in use in a period, filter[activeFrom] and filter[activeUntil]
        const { where: occupancyWhere, rest: filter } = splitOccupancyFilter(plainFilters);
        const { page: validPage, limit: validLimit } = PaginationHelper.validateAndNormalize({ page, limit });

        // Removed legacy search parameter handling - use filter.name or filter.address instead

        // Build flexible filter where clause
        const conditions = [columnWhere, occupancyWhere].filter((where) => where !== undefined);
        const extraWhere: Prisma.VenueWhereInput | undefined = conditions.length > 1 ? { AND: conditions } : conditions[0];
        const flexibleWhere = Object.keys(filter).length > 0 || extraWhere ? buildWhereClause<Prisma.VenueWhereInput>('venue', filter, extraWhere) : undefined;

        // Build select clause for attribute selection
        let select: Prisma.VenueSelect | undefined = undefined;
        if (fields && fields.length > 0) {
            try {
                const validFields = getValidFieldNames('venue');
                select = buildSelectClause<Prisma.VenueSelect>(fields, validFields);
            } catch (error) {
                throw new AppError('INVALID_FIELDS', (error as Error).message, 400);
            }
        }

        // Determine effective geographic area IDs using shared service
        const effectiveAreaIds = await this.geographicFilteringService.getEffectiveGeographicAreaIds(
            geographicAreaId,
            authorizedAreaIds,
            hasGeographicRestrictions
        );

        if (!effectiveAreaIds) {
            // No geographic filter, just apply flexible filters
            const { data, total } = await this.venueRepository.findAllPaginated(validPage, validLimit, flexibleWhere, select, sort);
            return PaginationHelper.createResponse(data, validPage, validLimit, total);
        }

        // Filter venues by geographic area with pagination and flexible filters
        const { data, total } = await this.venueRepository.findByGeographicAreaIdsPaginated(effectiveAreaIds, validPage, validLimit, flexibleWhere, select, sort);
        return PaginationHelper.createResponse(data, validPage, validLimit, total);
    }

    /** Values to filter a column of the list by, among the venues in the user's scope. */
    async getVenueFilterValues(column: string, search: string, limit: number, scope: FilterValuesScope): Promise<string[] | undefined> {
        const areaIds = await this.geographicFilteringService.getEffectiveGeographicAreaIds(
            scope.geographicAreaId,
            scope.authorizedAreaIds,
            scope.hasGeographicRestrictions
        );
        const where = areaIds ? { geographicAreaId: { in: areaIds } } : undefined;
        return suggestFilterValues(this.prisma, VENUE_FILTERS, column, where, search, limit);
    }

    async getVenueById(id: string, userId?: string, userRole?: string): Promise<Venue> {
        const venue = await this.venueRepository.findById(id);
        if (!venue) {
            throw new Error('Venue not found');
        }

        // Enforce geographic authorization if userId is provided
        if (userId) {
            // Administrator bypass
            if (userRole === 'ADMINISTRATOR') {
                return venue;
            }

            // Validate authorization to access the venue's geographic area
            const accessLevel = await this.geographicAuthorizationService.evaluateAccess(
                userId,
                venue.geographicAreaId
            );

            if (accessLevel === AccessLevel.NONE) {
                await this.geographicAuthorizationService.logAuthorizationDenial(
                    userId,
                    'VENUE',
                    id,
                    'GET'
                );
                throw new AppError(
                    'GEOGRAPHIC_AUTHORIZATION_DENIED',
                    'You do not have permission to access this venue',
                    403
                );
            }
        }

        return venue;
    }

    // Removed deprecated searchVenues method - use getVenuesFlexible with filter instead

    async createVenue(
        data: CreateVenueInput,
        authorizedAreaIds: string[] = [],
        hasGeographicRestrictions: boolean = false
    ): Promise<Venue> {
        if (!data.name || data.name.trim().length === 0) {
            throw new Error('Venue name is required');
        }

        if (!data.address || data.address.trim().length === 0) {
            throw new Error('Venue address is required');
        }

        if (!data.geographicAreaId) {
            throw new Error('Geographic area ID is required');
        }

        // Validate geographic area exists
        const areaExists = await this.geographicAreaRepository.exists(data.geographicAreaId);
        if (!areaExists) {
            throw new Error('Geographic area not found');
        }

        // Validate user has access to this geographic area
        if (hasGeographicRestrictions && !authorizedAreaIds.includes(data.geographicAreaId)) {
            throw new Error('GEOGRAPHIC_AUTHORIZATION_DENIED: You do not have permission to create venues in this geographic area');
        }

        // Validate latitude range if provided
        if (data.latitude !== undefined && (data.latitude < -90 || data.latitude > 90)) {
            throw new Error('Latitude must be between -90 and 90');
        }

        // Validate longitude range if provided
        if (data.longitude !== undefined && (data.longitude < -180 || data.longitude > 180)) {
            throw new Error('Longitude must be between -180 and 180');
        }

        return this.venueRepository.create(data);
    }

    async updateVenue(
        id: string,
        data: UpdateVenueInput,
        userId?: string,
        userRole?: string
    ): Promise<Venue> {
        // Validate authorization by calling getVenueById (which enforces geographic authorization)
        await this.getVenueById(id, userId, userRole);

        const existing = await this.venueRepository.findById(id);
        if (!existing) {
            throw new Error('Venue not found');
        }

        // Validate geographic area exists if provided
        if (data.geographicAreaId) {
            const areaExists = await this.geographicAreaRepository.exists(data.geographicAreaId);
            if (!areaExists) {
                throw new Error('Geographic area not found');
            }

            // Validate user has access to the new geographic area
            if (userId) {
                const accessLevel = await this.geographicAuthorizationService.evaluateAccess(
                    userId,
                    data.geographicAreaId
                );
                if (accessLevel === AccessLevel.NONE) {
                    throw new AppError(
                        'GEOGRAPHIC_AUTHORIZATION_DENIED',
                        'You do not have permission to move this venue to the specified geographic area',
                        403
                    );
                }
            }
        }

        // Validate latitude range if provided (skip validation if explicitly null for clearing)
        if (data.latitude !== undefined && data.latitude !== null && (data.latitude < -90 || data.latitude > 90)) {
            throw new Error('Latitude must be between -90 and 90');
        }

        // Validate longitude range if provided (skip validation if explicitly null for clearing)
        if (data.longitude !== undefined && data.longitude !== null && (data.longitude < -180 || data.longitude > 180)) {
            throw new Error('Longitude must be between -180 and 180');
        }

        try {
            return await this.venueRepository.update(id, data);
        } catch (error) {
            if (error instanceof Error && error.message === 'VERSION_CONFLICT') {
                throw new Error('VERSION_CONFLICT', { cause: error });
            }
            throw error;
        }
    }

    async deleteVenue(
        id: string,
        userId?: string,
        userRole?: string
    ): Promise<void> {
        // Validate authorization by calling getVenueById (which enforces geographic authorization)
        await this.getVenueById(id, userId, userRole);

        const existing = await this.venueRepository.findById(id);
        if (!existing) {
            throw new Error('Venue not found');
        }

        // Check for activity references
        const activityCount = await this.venueRepository.countActivityReferences(id);
        const participantCount = await this.venueRepository.countParticipantReferences(id);

        if (activityCount > 0 || participantCount > 0) {
            const references: string[] = [];
            if (activityCount > 0) references.push(`${activityCount} activity(ies)`);
            if (participantCount > 0) references.push(`${participantCount} participant(s)`);

            throw new Error(`Cannot delete venue. It is referenced by ${references.join(' and ')}`);
        }

        await this.venueRepository.delete(id);
    }

    async getVenueActivities(venueId: string, userId?: string, userRole?: string) {
        // Validate authorization by calling getVenueById (which enforces geographic authorization)
        await this.getVenueById(venueId, userId, userRole);

        return this.venueRepository.findActivities(venueId);
    }

    async getVenueParticipants(venueId: string, userId?: string, userRole?: string) {
        // Validate authorization by calling getVenueById (which enforces geographic authorization)
        await this.getVenueById(venueId, userId, userRole);

        const participants = await this.venueRepository.findParticipants(venueId);
        // Transform to include flattened populations array
        return transformParticipantResponses(participants);
    }

}
