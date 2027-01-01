import { Participant, Prisma } from '@prisma/client';
import { normalizeArrayParam, stringParam } from '../utils/query-params.utils';
import { ParticipantRepository } from '../repositories/participant.repository';
import { ParticipantAddressHistoryRepository } from '../repositories/participant-address-history.repository';
import { AssignmentRepository } from '../repositories/assignment.repository';
import { GeographicAuthorizationService, AccessLevel } from './geographic-authorization.service';
import { PrismaClient } from '@prisma/client';
import { PaginatedResponse, PaginationHelper } from '../utils/pagination';
import { AppError, ValidationError } from '../types/errors.types';
import { columnFiltersOf, FilterValuesScope, PARTICIPANT_FILTERS, suggestFilterValues } from '../utils/list-filters';
import { buildWhereClause, buildSelectClause, getValidFieldNames, FlexibleFilter } from '../utils/query-builder.util';
import { lifeDatesError, transformParticipantResponses } from '../utils/participant.utils';
import { ListSort } from '../utils/list-sort';
import { GeographicFilteringService } from './geographic-filtering.service';
import { attachCurrentVenues } from './current-venue';
import { calculateParticipantCohort, buildAgeCohortFilter, AgeCohort } from '../utils/age-cohort.utils';

export interface CreateParticipantInput {
    name: string;
    email?: string;
    phone?: string;
    notes?: string;
    dateOfBirth?: string;
    dateOfDeath?: string;
    dateOfRegistration?: string;
    nickname?: string;
    homeVenueId?: string;
}

export interface UpdateParticipantInput {
    name?: string;
    email?: string | null;
    phone?: string | null;
    notes?: string | null;
    dateOfBirth?: string | null;
    dateOfDeath?: string | null;
    dateOfRegistration?: string | null;
    nickname?: string | null;
    homeVenueId?: string | null;
    version?: number;
}

export interface CreateAddressHistoryInput {
    venueId: string;
    effectiveFrom: Date | null;
}

export interface UpdateAddressHistoryInput {
    venueId?: string;
    effectiveFrom?: Date | null;
}

export interface FlexibleParticipantQuery {
    page?: number;
    limit?: number;
    geographicAreaId?: string;
    // Removed legacy search parameter - use filter.name or filter.email instead
    filter?: FlexibleFilter;
    /** The rows that meet the column filters, as parseColumnFilters reads them. */
    columnFilters?: { where?: unknown; columns: string[] };
    fields?: string[];
    sort?: ListSort;
    authorizedAreaIds?: string[];
    hasGeographicRestrictions?: boolean;
}

export class ParticipantService {
    private geographicFilteringService: GeographicFilteringService;

    constructor(
        private participantRepository: ParticipantRepository,
        private addressHistoryRepository: ParticipantAddressHistoryRepository,
        private assignmentRepository: AssignmentRepository,
        private prisma: PrismaClient,
        private geographicAuthorizationService: GeographicAuthorizationService
    ) {
        this.geographicFilteringService = new GeographicFilteringService(prisma);
    }

    async getAllParticipants(geographicAreaId?: string, authorizedAreaIds: string[] = [], hasGeographicRestrictions: boolean = false): Promise<Participant[]> {
    // Removed legacy search parameter - use filter API instead

        // Determine effective geographic area IDs using shared service
        const effectiveAreaIds = await this.geographicFilteringService.getEffectiveGeographicAreaIds(
            geographicAreaId,
            authorizedAreaIds,
            hasGeographicRestrictions
        );

        if (!effectiveAreaIds) {
            // No geographic filter
            return this.participantRepository.findAll();
        }

        // Use effective area IDs for filtering
        const areaIds = effectiveAreaIds;

        // Get all participants with their most recent address
        type ParticipantWithAddress = Participant & {
            addressHistory: Array<{
                venue: { id: string; geographicAreaId: string };
            }>;
        };

        const allParticipants = await this.prisma.participant.findMany({
            include: {
                addressHistory: {
                    where: {
                        venue: {}, // Only include address history with valid venues (venue exists)
                    },
                    orderBy: { effectiveFrom: { sort: 'desc', nulls: 'last' } },
                    take: 1,
                    include: { venue: true }
                }
            },
            orderBy: { name: 'asc' }
        }) as ParticipantWithAddress[];

        // Filter to only those whose current address is in the geographic area
        const filteredParticipants = allParticipants.filter(p =>
            p.addressHistory.length > 0 &&
            p.addressHistory[0].venue && // Ensure venue exists
            areaIds.includes(p.addressHistory[0].venue.geographicAreaId)
        );

        // Remove the included relations for the response
        return filteredParticipants.map(({ addressHistory, ...participant }) => participant as Participant);
    }

    /**
     * Get participants with flexible filtering and customizable attribute selection
     * Supports unified filter[fieldName] + fields parameters
     */
    async getParticipantsFlexible(query: FlexibleParticipantQuery): Promise<PaginatedResponse<Participant>> {
        const { page, limit, geographicAreaId, fields, sort, authorizedAreaIds = [], hasGeographicRestrictions = false } = query;
        const { page: validPage, limit: validLimit } = PaginationHelper.validateAndNormalize({ page, limit });

        // Filters on any column, filter[<column>][<operator>]; the rest are the older filters
        const { where: columnWhere, rest } = columnFiltersOf(query.filter, query.columnFilters, PARTICIPANT_FILTERS);
        const filter: FlexibleFilter | undefined = query.filter && rest;

        // Validate roleIds if provided
        if (filter?.roleIds) {
            // Normalize to array first (handle comma-separated strings)
            const roleIdsArray = Array.isArray(filter.roleIds)
                ? filter.roleIds
                : (typeof filter.roleIds === 'string'
                    ? filter.roleIds.split(',').map(v => v.trim()).filter(v => v.length > 0)
                    : [filter.roleIds]);

            // Then validate each UUID
            for (const roleId of roleIdsArray) {
                if (typeof roleId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roleId)) {
                    throw new AppError('VALIDATION_ERROR', `Invalid role ID format: ${roleId}`, 400);
                }
            }
        }

        // Validate activity date range if provided
        if (filter?.activityStartDate) {
            const startDate = new Date(String(filter.activityStartDate));
            if (isNaN(startDate.getTime())) {
                throw new AppError('VALIDATION_ERROR', `Invalid activityStartDate format: ${filter.activityStartDate}`, 400);
            }
        }
        if (filter?.activityEndDate) {
            const endDate = new Date(String(filter.activityEndDate));
            if (isNaN(endDate.getTime())) {
                throw new AppError('VALIDATION_ERROR', `Invalid activityEndDate format: ${filter.activityEndDate}`, 400);
            }
        }

        // Removed legacy search parameter handling - use filter.name or filter.email instead

        // Extract ageCohorts from filter for special handling (requires date range conversion)
        let ageCohortWhere: Prisma.ParticipantWhereInput | undefined = undefined;
        let filterWithoutCohorts = filter;

        if (filter?.ageCohorts) {
            const cohorts = normalizeArrayParam(filter.ageCohorts) ?? [];

            if (cohorts.length > 0) {
                // Validate cohort names
                const validCohorts = Object.values(AgeCohort);
                const invalidCohorts = cohorts.filter(c => !validCohorts.includes(c as AgeCohort));
                if (invalidCohorts.length > 0) {
                    throw new AppError(
                        'VALIDATION_ERROR',
                        `Invalid age cohort names: ${invalidCohorts.join(', ')}. Valid values are: ${validCohorts.join(', ')}`,
                        400
                    );
                }

                // Convert cohorts to date range conditions
                ageCohortWhere = buildAgeCohortFilter(cohorts as AgeCohort[]);
            }

            // Remove ageCohorts from filter object to avoid passing to buildWhereClause
            const { ageCohorts: _, ...restFilter } = filter;
            filterWithoutCohorts = restFilter;
        }

        // Extract populationIds from filter for special handling (many-to-many relationship)
        let populationWhere: Prisma.ParticipantWhereInput | undefined = undefined;
        let filterWithoutPopulations = filterWithoutCohorts;

        if (filterWithoutCohorts?.populationIds) {
            // Normalize to array (handle comma-separated strings)
            const populationIds = normalizeArrayParam(filterWithoutCohorts.populationIds) ?? [];

            if (populationIds.length > 0) {
                // Build nested query for many-to-many relationship through ParticipantPopulation
                populationWhere = {
                    participantPopulations: {
                        some: {
                            populationId: { in: populationIds }
                        }
                    }
                };
            }

            // Remove populationIds from filter object to avoid passing to buildWhereClause
            const { populationIds: _, ...restFilter } = filterWithoutCohorts;
            filterWithoutPopulations = restFilter;
        }

        // Extract roleIds and activity date range from filter for special handling (requires Assignment table join)
        let assignmentWhere: Prisma.ParticipantWhereInput | undefined = undefined;
        let filterWithoutAssignments = filterWithoutPopulations;

        if (filterWithoutPopulations?.roleIds || filterWithoutPopulations?.activityStartDate || filterWithoutPopulations?.activityEndDate) {
            assignmentWhere = this.buildAssignmentFilter(
                normalizeArrayParam(filterWithoutPopulations.roleIds),
                stringParam(filterWithoutPopulations.activityStartDate),
                stringParam(filterWithoutPopulations.activityEndDate)
            );

            // Remove assignment-based filters from filter object
            const { roleIds: _r, activityStartDate: _s, activityEndDate: _e, ...restFilter } = filterWithoutPopulations;
            filterWithoutAssignments = restFilter;
        }

        // Build flexible filter where clause (without populationIds, ageCohorts, roleIds, and activity dates)
        const flexibleWhere = filterWithoutAssignments ? buildWhereClause<Prisma.ParticipantWhereInput>('participant', filterWithoutAssignments) : undefined;

        // Build select clause for attribute selection
        let select: Prisma.ParticipantSelect | undefined = undefined;
        if (fields && fields.length > 0) {
            try {
                const validFields = getValidFieldNames('participant');
                select = buildSelectClause<Prisma.ParticipantSelect>(fields, validFields);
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

        // Where the participant lives now decides which area they belong to
        const areaWhere = effectiveAreaIds && { venueView: { geographicAreaId: { in: effectiveAreaIds } } };

        // Merge all filters using AND logic
        const whereClauses = [areaWhere, ageCohortWhere, populationWhere, assignmentWhere, flexibleWhere, columnWhere]
            .filter((clause): clause is Prisma.ParticipantWhereInput => !!clause);
        const where = whereClauses.length > 0 ? { AND: whereClauses } : undefined;

        const { data, total } = await this.participantRepository.findAllPaginated(validPage, validLimit, where, select, sort);
        const items: Participant[] = select
            ? data
            : await attachCurrentVenues(this.prisma, 'participant', transformParticipantResponses(data));

        return PaginationHelper.createResponse(items, validPage, validLimit, total);
    }

    async getParticipantById(id: string, userId?: string, userRole?: string): Promise<Participant & { ageCohort: string }> {
        const participant = await this.participantRepository.findById(id);
        if (!participant) {
            throw new Error('Participant not found');
        }

        // Enforce geographic authorization if userId is provided
        if (userId) {
            // Administrator bypass
            if (userRole === 'ADMINISTRATOR') {
                return {
                    ...participant,
                    ageCohort: calculateParticipantCohort(participant)
                };
            }

            // Determine participant's current home venue from address history
            const currentAddress = await this.addressHistoryRepository.getCurrentAddress(id);

            if (currentAddress) {
                // Get the venue to access its geographic area
                const venue = await this.prisma.venue.findUnique({
                    where: { id: currentAddress.venueId },
                });

                if (venue) {
                    // Validate authorization to access the venue's geographic area
                    const accessLevel = await this.geographicAuthorizationService.evaluateAccess(
                        userId,
                        venue.geographicAreaId
                    );

                    if (accessLevel === AccessLevel.NONE) {
                        // Log authorization denial
                        await this.geographicAuthorizationService.logAuthorizationDenial(
                            userId,
                            'PARTICIPANT',
                            id,
                            'GET'
                        );

                        throw new AppError(
                            'GEOGRAPHIC_AUTHORIZATION_DENIED',
                            'You do not have permission to access this participant',
                            403
                        );
                    }
                }
            }
            // If no address history, allow access (participant not yet associated with any area)
        }

        return {
            ...participant,
            ageCohort: calculateParticipantCohort(participant)
        };
    }

    /** Values to filter a column of the list by, among the participants in the user's scope. */
    async getParticipantFilterValues(column: string, search: string, limit: number, scope: FilterValuesScope): Promise<string[] | undefined> {
        const areaIds = await this.geographicFilteringService.getEffectiveGeographicAreaIds(
            scope.geographicAreaId,
            scope.authorizedAreaIds,
            scope.hasGeographicRestrictions
        );
        const where = areaIds ? { venueView: { is: { geographicAreaId: { in: areaIds } } } } : undefined;
        return suggestFilterValues(this.prisma, PARTICIPANT_FILTERS, column, where, search, limit);
    }

    // Removed deprecated searchParticipants method - use getParticipantsFlexible with filter instead

    async createParticipant(data: CreateParticipantInput): Promise<Participant> {
        // Validate required fields
        if (!data.name || data.name.trim().length === 0) {
            throw new Error('Participant name is required');
        }

        // Validate email format if provided
        if (data.email) {
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(data.email)) {
                throw new Error('Invalid email format');
            }

            // Validate email uniqueness
            const existing = await this.participantRepository.findByEmail(data.email);
            if (existing) {
                throw new Error('Participant with this email already exists');
            }
        }

        const dateOfBirth = data.dateOfBirth ? new Date(data.dateOfBirth) : null;
        const dateOfDeath = data.dateOfDeath ? new Date(data.dateOfDeath) : null;
        const datesError = lifeDatesError(dateOfBirth, dateOfDeath);
        if (datesError) throw new ValidationError(datesError);

        // Validate home venue if provided
        if (data.homeVenueId) {
            const venueExists = await this.prisma.venue.findUnique({
                where: { id: data.homeVenueId },
            });
            if (!venueExists) {
                throw new Error('Home venue not found');
            }
        }

        // Create participant and address history in a transaction
        return this.prisma.$transaction(async (tx) => {
            const participant = await tx.participant.create({
                data: {
                    name: data.name,
                    email: data.email || null,
                    phone: data.phone,
                    notes: data.notes,
                    dateOfBirth,
                    dateOfDeath,
                    dateOfRegistration: data.dateOfRegistration ? new Date(data.dateOfRegistration) : null,
                    nickname: data.nickname,
                },
            });

            // Create initial address history if home venue provided
            if (data.homeVenueId) {
                await tx.participantAddressHistory.create({
                    data: {
                        participantId: participant.id,
                        venueId: data.homeVenueId,
                        effectiveFrom: new Date(),
                    },
                });
            }

            return participant;
        });
    }

    async updateParticipant(id: string, data: UpdateParticipantInput, userId?: string, userRole?: string): Promise<Participant> {
        // Validate authorization by calling getParticipantById (which enforces geographic authorization)
        await this.getParticipantById(id, userId, userRole);

        const existing = await this.participantRepository.findById(id);
        if (!existing) {
            throw new Error('Participant not found');
        }

        // Validate email format if provided
        if (data.email) {
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(data.email)) {
                throw new Error('Invalid email format');
            }

            // Validate email uniqueness
            const duplicate = await this.participantRepository.findByEmail(data.email);
            if (duplicate && duplicate.id !== id) {
                throw new Error('Participant with this email already exists');
            }
        }

        // Validate the new dates together with the stored ones that stay
        if (data.dateOfBirth || data.dateOfDeath) {
            const after = (change: string | null | undefined, stored: Date | null) =>
                change === undefined ? stored : change ? new Date(change) : null;
            const datesError = lifeDatesError(
                after(data.dateOfBirth, existing.dateOfBirth),
                after(data.dateOfDeath, existing.dateOfDeath)
            );
            if (datesError) throw new ValidationError(datesError);
        }

        // Handle home venue update with simplified temporal tracking
        if (data.homeVenueId !== undefined) {
            // Validate venue exists
            if (data.homeVenueId) {
                const venueExists = await this.prisma.venue.findUnique({
                    where: { id: data.homeVenueId },
                });
                if (!venueExists) {
                    throw new Error('Home venue not found');
                }

                // Validate user has access to the new venue's geographic area
                if (userId) {
                    const accessLevel = await this.geographicAuthorizationService.evaluateAccess(
                        userId,
                        venueExists.geographicAreaId
                    );
                    if (accessLevel === AccessLevel.NONE) {
                        throw new AppError(
                            'GEOGRAPHIC_AUTHORIZATION_DENIED',
                            'You do not have permission to assign this participant to the specified venue',
                            403
                        );
                    }
                }
            }

            // Get current address
            const currentAddress = await this.addressHistoryRepository.getCurrentAddress(id);

            // Only update if venue is different
            if (!currentAddress || currentAddress.venueId !== data.homeVenueId) {
                // Create new address history if new venue provided
                if (data.homeVenueId) {
                    const now = new Date();

                    // Check for duplicate effectiveFrom
                    const hasDuplicate = await this.addressHistoryRepository.hasDuplicateEffectiveFrom(
                        id,
                        now
                    );

                    if (!hasDuplicate) {
                        await this.prisma.participantAddressHistory.create({
                            data: {
                                participantId: id,
                                venueId: data.homeVenueId,
                                effectiveFrom: now,
                            },
                        });
                    }
                }
            }
        }

        // Update participant basic fields
        // Use 'in' operator to distinguish between undefined (omit) and null (clear)
        const updateData: {
            name?: string;
            email?: string | null;
            phone?: string | null;
            notes?: string | null;
            dateOfBirth?: Date | null;
            dateOfDeath?: Date | null;
            dateOfRegistration?: Date | null;
            nickname?: string | null;
            version?: number;
        } = {};
        if ('name' in data) updateData.name = data.name;
        if ('email' in data) updateData.email = data.email;
        if ('phone' in data) updateData.phone = data.phone;
        if ('notes' in data) updateData.notes = data.notes;
        if ('dateOfBirth' in data) {
            updateData.dateOfBirth = data.dateOfBirth ? new Date(data.dateOfBirth) : null;
        }
        if ('dateOfDeath' in data) {
            updateData.dateOfDeath = data.dateOfDeath ? new Date(data.dateOfDeath) : null;
        }
        if ('dateOfRegistration' in data) {
            updateData.dateOfRegistration = data.dateOfRegistration ? new Date(data.dateOfRegistration) : null;
        }
        if ('nickname' in data) updateData.nickname = data.nickname;
        if ('version' in data) updateData.version = data.version;

        try {
            return await this.participantRepository.update(id, updateData);
        } catch (error) {
            if (error instanceof Error && error.message === 'VERSION_CONFLICT') {
                throw new Error('VERSION_CONFLICT', { cause: error });
            }
            throw error;
        }
    }

    async deleteParticipant(id: string, userId?: string, userRole?: string): Promise<void> {
        // Validate authorization by calling getParticipantById (which enforces geographic authorization)
        await this.getParticipantById(id, userId, userRole);

        await this.participantRepository.delete(id);
    }

    async getAddressHistory(participantId: string, userId?: string, userRole?: string) {
        // Validate authorization by calling getParticipantById (which enforces geographic authorization)
        await this.getParticipantById(participantId, userId, userRole);

        const participant = await this.participantRepository.findById(participantId);
        if (!participant) {
            throw new Error('Participant not found');
        }

        return this.addressHistoryRepository.findByParticipantId(participantId);
    }

    async createAddressHistory(participantId: string, data: CreateAddressHistoryInput) {
        // Validate participant exists
        const participant = await this.participantRepository.findById(participantId);
        if (!participant) {
            throw new Error('Participant not found');
        }

        // Validate venue exists
        const venue = await this.prisma.venue.findUnique({
            where: { id: data.venueId },
        });
        if (!venue) {
            throw new Error('Venue not found');
        }

        // Use provided effectiveFrom, or null if not provided
        const effectiveDate = data.effectiveFrom !== undefined ? data.effectiveFrom : null;

        // Check for duplicate effectiveFrom (including null)
        const hasDuplicate = await this.addressHistoryRepository.hasDuplicateEffectiveFrom(
            participantId,
            effectiveDate
        );
        if (hasDuplicate) {
            throw new Error(
                effectiveDate === null
                    ? 'An address history record with null effective date (initial address) already exists for this participant'
                    : 'An address history record with this effectiveFrom date already exists for this participant'
            );
        }

        // Validate at most one null effectiveFrom per participant
        if (effectiveDate === null) {
            const hasNullDate = await this.addressHistoryRepository.hasNullEffectiveFrom(participantId);
            if (hasNullDate) {
                throw new Error('Only one address history record can have a null effective date per participant');
            }
        }

        return this.addressHistoryRepository.create({
            participantId,
            venueId: data.venueId,
            effectiveFrom: effectiveDate,
        });
    }

    async updateAddressHistory(
        participantId: string,
        historyId: string,
        data: UpdateAddressHistoryInput
    ) {
        // Validate participant exists
        const participant = await this.participantRepository.findById(participantId);
        if (!participant) {
            throw new Error('Participant not found');
        }

        // Validate address history record exists and belongs to participant
        const history = await this.addressHistoryRepository.findById(historyId);
        if (!history) {
            throw new Error('Address history record not found');
        }
        if (history.participantId !== participantId) {
            throw new Error('Address history record does not belong to this participant');
        }

        // Validate venue if provided
        if (data.venueId) {
            const venue = await this.prisma.venue.findUnique({
                where: { id: data.venueId },
            });
            if (!venue) {
                throw new Error('Venue not found');
            }
        }

        // Check for duplicate effectiveFrom if updating effectiveFrom
        if (data.effectiveFrom) {
            const hasDuplicate = await this.addressHistoryRepository.hasDuplicateEffectiveFrom(
                participantId,
                data.effectiveFrom,
                historyId
            );
            if (hasDuplicate) {
                throw new Error('An address history record with this effectiveFrom date already exists for this participant');
            }
        }

        return this.addressHistoryRepository.update(historyId, data);
    }

    async deleteAddressHistory(participantId: string, historyId: string) {
        // Validate participant exists
        const participant = await this.participantRepository.findById(participantId);
        if (!participant) {
            throw new Error('Participant not found');
        }

        // Validate address history record exists and belongs to participant
        const history = await this.addressHistoryRepository.findById(historyId);
        if (!history) {
            throw new Error('Address history record not found');
        }
        if (history.participantId !== participantId) {
            throw new Error('Address history record does not belong to this participant');
        }

        await this.addressHistoryRepository.delete(historyId);
    }

    async getParticipantActivities(participantId: string, userId?: string, userRole?: string) {
        // Validate authorization by calling getParticipantById (which enforces geographic authorization)
        await this.getParticipantById(participantId, userId, userRole);

        // Get assignments with activity and role details
        return this.assignmentRepository.findByParticipantId(participantId);
    }

    /**
     * Build Assignment table filter for role and activity date range filtering
     * @private
     */
    private buildAssignmentFilter(
        roleIds?: string | string[],
        activityStartDate?: string,
        activityEndDate?: string
    ): Prisma.ParticipantWhereInput | undefined {
        const hasRoleFilter = roleIds && (Array.isArray(roleIds) ? roleIds.length > 0 : true);
        const hasDateFilter = activityStartDate || activityEndDate;

        if (!hasRoleFilter && !hasDateFilter) {
            return undefined;
        }

        // Normalize roleIds to array
        let normalizedRoleIds: string[] | undefined;
        if (hasRoleFilter) {
            normalizedRoleIds = Array.isArray(roleIds)
                ? roleIds
                : (typeof roleIds === 'string'
                    ? roleIds.split(',').map(v => v.trim()).filter(v => v.length > 0)
                    : [roleIds as string]);
        }

        const assignmentCondition: Prisma.AssignmentWhereInput = {};

        // Add role filter
        if (normalizedRoleIds && normalizedRoleIds.length > 0) {
            assignmentCondition.roleId = { in: normalizedRoleIds };
        }

        // Add activity date range filter. The participant's own participation period
        // (effectiveFrom/effectiveTo, null = activity bounds) must also overlap the range.
        if (hasDateFilter) {
            assignmentCondition.activity = this.buildActivityDateFilter(activityStartDate, activityEndDate);
            const periodConditions: Prisma.AssignmentWhereInput[] = [];
            if (activityEndDate) {
                periodConditions.push({
                    OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: new Date(activityEndDate) } }],
                });
            }
            if (activityStartDate) {
                periodConditions.push({
                    OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date(activityStartDate) } }],
                });
            }
            if (periodConditions.length > 0) {
                assignmentCondition.AND = periodConditions;
            }
        }

        return {
            assignments: {
                some: assignmentCondition
            }
        };
    }

    /**
     * Build Activity date filter with overlap logic
     * @private
     */
    private buildActivityDateFilter(startDate?: string, endDate?: string): Prisma.ActivityWhereInput {
        if (!startDate && !endDate) {
            return {};
        }

        if (startDate && endDate) {
            // Overlap logic: activity overlaps with filter range
            // (activity.startDate <= filterEndDate) AND (activity.endDate >= filterStartDate OR activity.endDate IS NULL)
            return {
                AND: [
                    { startDate: { lte: new Date(endDate) } },
                    {
                        OR: [
                            { endDate: { gte: new Date(startDate) } },
                            { endDate: null } // Ongoing activities
                        ]
                    }
                ]
            };
        } else if (startDate) {
            // Activities starting on or after date
            return {
                startDate: { gte: new Date(startDate) }
            };
        } else if (endDate) {
            // Activities ending on or before date (or ongoing)
            return {
                OR: [
                    { endDate: { lte: new Date(endDate) } },
                    { endDate: null }
                ]
            };
        }

        return {};
    }
}
