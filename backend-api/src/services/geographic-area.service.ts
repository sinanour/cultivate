import { GeographicArea, AreaType, PrismaClient, Prisma } from '@prisma/client';
import { GeographicAreaRepository, GeographicAreaNode } from '../repositories/geographic-area.repository';
import { GeographicAuthorizationService, AccessLevel } from './geographic-authorization.service';
import { PaginatedResponse, PaginationHelper } from '../utils/pagination';
import { generateCSV, formatDateForCSV, parseCSV } from '../utils/csv.utils';
import { ImportResult } from '../types/csv.types';
import { GeographicAreaImportSchema } from '../utils/validation.schemas';
import { AppError } from '../types/errors.types';
import { buildWhereClause, buildSelectClause, getValidFieldNames, FlexibleFilter } from '../utils/query-builder.util';
import { GeographicFilteringService } from './geographic-filtering.service';
import { livingFilter } from '../utils/age-cohort.utils';

export interface CreateGeographicAreaInput {
    name: string;
    areaType: AreaType;
    parentGeographicAreaId?: string;
}

export interface UpdateGeographicAreaInput {
    name?: string;
    areaType?: AreaType;
    parentGeographicAreaId?: string | null;
    version?: number;
}

export interface GeographicAreaStatistics {
    totalActivities: number;
    totalParticipants: number;
    totalVenues: number;
    activeActivities: number;
}

export interface FlexibleGeographicAreaQuery {
    page?: number;
    limit?: number;
    geographicAreaId?: string;
    depth?: number;
    filter?: FlexibleFilter;
    fields?: string[];
    authorizedAreaIds?: string[];
    hasGeographicRestrictions?: boolean;
    readOnlyAreaIds?: string[];
}

/** An area of a flexibly queried tree. The fields depend on the request, so only the base area is guaranteed. */
type FlexibleAreaNode = GeographicArea & { childCount: number; children?: FlexibleAreaNode[] };

export class GeographicAreaService {
    private geographicFilteringService: GeographicFilteringService;

    constructor(
        private geographicAreaRepository: GeographicAreaRepository,
        private prisma: PrismaClient,
        private geographicAuthorizationService: GeographicAuthorizationService
    ) {
        this.geographicFilteringService = new GeographicFilteringService(prisma);
    }

    /**
     * Flattens a nested geographic area structure (with children property) into a flat array
     */
    private flattenGeographicAreas(areas: GeographicAreaNode[]): GeographicArea[] {
        const result: GeographicArea[] = [];

        for (const area of areas) {
            // Add the area itself (without children property)
            const { children, ...areaWithoutChildren } = area;
            result.push(areaWithoutChildren);

            // Recursively add children
            if (children && children.length > 0) {
                result.push(...this.flattenGeographicAreas(children));
            }
        }

        return result;
    }

    async getAllGeographicAreas(
        geographicAreaId?: string,
        depth?: number,
        authorizedAreaIds: string[] = [],
        hasGeographicRestrictions: boolean = false,
        readOnlyAreaIds: string[] = []
    ): Promise<GeographicArea[]> {
        // Removed legacy search parameter - use filter API instead

        // Determine effective geographic area IDs
        const effectiveAreaIds = await this.geographicFilteringService.getEffectiveGeographicAreaIds(
            geographicAreaId,
            authorizedAreaIds,
            hasGeographicRestrictions
        );

        // If depth is specified, use depth-limited fetching
        if (depth !== undefined) {
            if (effectiveAreaIds) {
                // User has geographic restrictions
                if (geographicAreaId) {
                    // Explicit filter: fetch from the specified area
                    const requestedArea = await this.geographicAreaRepository.findById(geographicAreaId);
                    if (!requestedArea) {
                        throw new Error('Geographic area not found');
                    }

                    // Fetch children of the requested area
                    // Note: findWithDepth has an off-by-one - depth=N fetches N+1 levels
                    // So to get depth levels, we need to call with depth-1
                    const fetchDepth = Math.max(0, depth - 1);
                    const children = await this.geographicAreaRepository.findWithDepth(geographicAreaId, fetchDepth);

                    // Flatten and combine with requested area
                    const flatChildren = this.flattenGeographicAreas(children);
                    const allAreas = [requestedArea, ...flatChildren];

                    // Filter to only authorized areas
                    const allowedAreaIds = new Set(effectiveAreaIds);
                    const readOnlyIds = new Set(readOnlyAreaIds);
                    const authorizedAreas = allAreas.filter(area =>
                        allowedAreaIds.has(area.id) || readOnlyIds.has(area.id)
                    );

                    // Fetch and filter ancestors for context
                    const ancestors = await this.geographicAreaRepository.findAncestors(geographicAreaId);

                    // Filter ancestors by authorization if user has restrictions
                    let authorizedAncestors = ancestors;
                    if (hasGeographicRestrictions) {
                        const authorizedSet = new Set([...authorizedAreaIds, ...readOnlyAreaIds]);
                        authorizedAncestors = ancestors.filter(a => authorizedSet.has(a.id));
                    }

                    return [...authorizedAncestors, ...authorizedAreas];
                } else {
                    // No explicit filter - fetch from authorized top-level areas only
                    // Find which authorized areas are top-level (have no parent or parent is not authorized)
                    const allAuthorizedIds = [...effectiveAreaIds, ...readOnlyAreaIds];
                    const allAuthorizedAreas = await this.prisma.geographicArea.findMany({
                        where: { id: { in: allAuthorizedIds } },
                        include: { parent: true },
                    });

                    // Find top-level authorized areas (no parent or parent not in authorized set)
                    const authorizedSet = new Set(allAuthorizedIds);
                    const topLevelAuthorizedAreas = allAuthorizedAreas.filter(area =>
                        !area.parentGeographicAreaId || !authorizedSet.has(area.parentGeographicAreaId)
                    );

                    // Fetch children for each top-level authorized area
                    const areasWithChildren = await Promise.all(
                        topLevelAuthorizedAreas.map(async (topArea) => {
                            if (depth === 0) {
                                return [topArea];
                            }
                            // findWithDepth(parentId, depth) fetches children of parentId up to depth levels
                            // Note: findWithDepth has an off-by-one - depth=N fetches N+1 levels
                            // So to get depth levels, we need to call with depth-1
                            const fetchDepth = Math.max(0, depth - 1);
                            const children = await this.geographicAreaRepository.findWithDepth(topArea.id, fetchDepth);

                            // Flatten the nested structure
                            const flatChildren = this.flattenGeographicAreas(children);

                            // Filter children to only authorized
                            const allowedAreaIds = new Set(effectiveAreaIds);
                            const readOnlyIds = new Set(readOnlyAreaIds);
                            const authorizedChildren = flatChildren.filter(child =>
                                allowedAreaIds.has(child.id) || readOnlyIds.has(child.id)
                            );
                            return [topArea, ...authorizedChildren];
                        })
                    );

                    return areasWithChildren.flat();
                }
            } else {
            // No restrictions - fetch normally
                const parentId = geographicAreaId || null;
                const areas = await this.geographicAreaRepository.findWithDepth(parentId, depth);

                if (geographicAreaId) {
                    const ancestors = await this.geographicAreaRepository.findAncestors(geographicAreaId);
                    return [...ancestors, ...areas];
                }

                return areas;
            }
        }

        if (!effectiveAreaIds) {
            // No geographic filter, use repository
            const areas = await this.geographicAreaRepository.findAll();
            // Add childCount to each area
            return Promise.all(areas.map(async (area) => ({
                ...area,
                childCount: await this.geographicAreaRepository.countChildren(area.id),
            })));
        }

        // When filtering by geographic area, include the selected area, its descendants, and ancestors
        const selectedArea = geographicAreaId ? await this.geographicAreaRepository.findById(geographicAreaId) : null;

        let allAreaIds: string[];
        if (selectedArea) {
            // Explicit filter: Get ancestors for navigation context
            const ancestors = await this.geographicAreaRepository.findAncestors(geographicAreaId!);

            // Filter ancestors by authorization if user has restrictions
            let ancestorIds = ancestors.map(a => a.id);
            if (hasGeographicRestrictions) {
                const authorizedSet = new Set([...authorizedAreaIds, ...readOnlyAreaIds]);
                ancestorIds = ancestorIds.filter(id => authorizedSet.has(id));
            }

            // Combine: selected area + descendants (from effectiveAreaIds) + direct ancestors ONLY
            // Do NOT include siblings or descendants of ancestors
            allAreaIds = [...new Set([...effectiveAreaIds, ...ancestorIds])];
        } else {
            // No explicit filter, but user has restrictions
            // Include authorized areas + read-only ancestors for navigation context
            allAreaIds = [...new Set([...effectiveAreaIds, ...readOnlyAreaIds])];
        }

        // Fetch all areas
        const allAreas = await this.prisma.geographicArea.findMany({
            where: {
                id: { in: allAreaIds }
            },
            orderBy: { name: 'asc' },
            include: {
                parent: true,
            },
        });

        // Add childCount to each area
        return Promise.all(allAreas.map(async (area) => ({
            ...area,
            childCount: await this.geographicAreaRepository.countChildren(area.id),
        })));
    }

    // Removed deprecated filterAreasRecursively method - use filter API instead

    async getAllGeographicAreasPaginated(
        page?: number,
        limit?: number,
        geographicAreaId?: string,
        depth?: number,
        authorizedAreaIds: string[] = [],
        hasGeographicRestrictions: boolean = false,
        readOnlyAreaIds: string[] = []
    ): Promise<PaginatedResponse<GeographicArea>> {
        // Removed legacy search parameter - use filter API instead
        const { page: validPage, limit: validLimit } = PaginationHelper.validateAndNormalize({ page, limit });

        // If depth is specified, use non-paginated depth-limited fetching
        // (pagination doesn't make sense with hierarchical depth-limited data)
        if (depth !== undefined) {
            const areas = await this.getAllGeographicAreas(
                geographicAreaId,
                depth,
                authorizedAreaIds,
                hasGeographicRestrictions,
                readOnlyAreaIds
            );
            return PaginationHelper.createResponse(areas, validPage, validLimit, areas.length);
        }

        // Determine effective geographic area IDs
        const effectiveAreaIds = await this.geographicFilteringService.getEffectiveGeographicAreaIds(
            geographicAreaId,
            authorizedAreaIds,
            hasGeographicRestrictions
        );

        if (!effectiveAreaIds) {
            const { data, total } = await this.geographicAreaRepository.findAllPaginated(validPage, validLimit, {});
            // Add childCount to each area
            const dataWithCount = await Promise.all(data.map(async (area) => ({
                ...area,
                childCount: await this.geographicAreaRepository.countChildren(area.id),
            })));
            return PaginationHelper.createResponse(dataWithCount, validPage, validLimit, total);
        }

        // When filtering by geographic area, include the selected area, its descendants, and ancestors
        const selectedArea = geographicAreaId ? await this.geographicAreaRepository.findById(geographicAreaId) : null;

        let allAreaIds: string[];
        if (selectedArea) {
            // Explicit filter: Get ancestors for navigation context
            const ancestors = await this.geographicAreaRepository.findAncestors(geographicAreaId!);

            // Filter ancestors by authorization if user has restrictions
            let ancestorIds = ancestors.map(a => a.id);
            if (hasGeographicRestrictions) {
                const authorizedSet = new Set([...authorizedAreaIds, ...readOnlyAreaIds]);
                ancestorIds = ancestorIds.filter(id => authorizedSet.has(id));
            }

            // Combine: selected area + descendants (from effectiveAreaIds) + direct ancestors ONLY
            // Do NOT include siblings or descendants of ancestors
            allAreaIds = [...new Set([...effectiveAreaIds, ...ancestorIds])];
        } else {
            // No explicit filter, but user has restrictions
            // Include authorized areas + read-only ancestors for navigation context
            allAreaIds = [...new Set([...effectiveAreaIds, ...readOnlyAreaIds])];
        }

        // Fetch all areas
        const allAreas = await this.prisma.geographicArea.findMany({
            where: {
                id: { in: allAreaIds }
            },
            orderBy: { name: 'asc' },
            include: {
                parent: true,
            },
        });

        // Add childCount to each area
        const allAreasWithCount = await Promise.all(allAreas.map(async (area) => ({
            ...area,
            childCount: await this.geographicAreaRepository.countChildren(area.id),
        })));

        // Apply pagination
        const total = allAreasWithCount.length;
        const skip = (validPage - 1) * validLimit;
        const paginatedAreas = allAreasWithCount.slice(skip, skip + validLimit);

        return PaginationHelper.createResponse(paginatedAreas, validPage, validLimit, total);
    }

    /**
     * Get geographic areas with flexible filtering and customizable attribute selection (non-paginated)
     * Supports filter[name], filter[areaType], filter[parentGeographicAreaId] and fields parameter
     */
    async getAllGeographicAreasFlexible(query: FlexibleGeographicAreaQuery): Promise<GeographicArea[]> {
        const {
            geographicAreaId,
            depth,
            filter,
            fields,
            authorizedAreaIds = [],
            hasGeographicRestrictions = false,
            readOnlyAreaIds = []
        } = query;

        // Build flexible filter where clause
        const flexibleWhere = filter ? buildWhereClause<Prisma.GeographicAreaWhereInput>('geographicArea', filter) : undefined;

        // Build select clause for attribute selection
        let select: Prisma.GeographicAreaSelect | undefined = undefined;
        if (fields && fields.length > 0) {
            try {
                const validFields = getValidFieldNames('geographicArea');
                select = buildSelectClause<Prisma.GeographicAreaSelect>(fields, validFields);
            } catch (error) {
                throw new AppError('INVALID_FIELDS', (error as Error).message, 400);
            }
        }

        // Determine effective geographic area IDs
        const effectiveAreaIds = await this.geographicFilteringService.getEffectiveGeographicAreaIds(
            geographicAreaId,
            authorizedAreaIds,
            hasGeographicRestrictions
        );

        // If depth is specified, use depth-limited fetching
        if (depth !== undefined) {
            let areas: GeographicArea[];

            if (effectiveAreaIds) {
                // User has geographic restrictions
                if (geographicAreaId) {
                    // Explicit filter: fetch from the specified area
                    const requestedArea = await this.geographicAreaRepository.findById(geographicAreaId);
                    if (!requestedArea) {
                        throw new Error('Geographic area not found');
                    }

                    // Fetch children of the requested area
                    // Note: findWithDepth has an off-by-one - depth=N fetches N+1 levels
                    // So to get depth levels, we need to call with depth-1
                    const fetchDepth = Math.max(0, depth - 1);
                    const children = await this.geographicAreaRepository.findWithDepth(geographicAreaId, fetchDepth);

                    // Flatten and combine with requested area
                    const flatChildren = this.flattenGeographicAreas(children);
                    const allAreas = [requestedArea, ...flatChildren];

                    // Filter to only authorized areas
                    const allowedAreaIds = new Set(effectiveAreaIds);
                    const readOnlyIds = new Set(readOnlyAreaIds);
                    let authorizedAreas = allAreas.filter(area =>
                        allowedAreaIds.has(area.id) || readOnlyIds.has(area.id)
                    );

                    // Apply flexible filter if provided
                    if (flexibleWhere) {
                        const queryOptions: Prisma.GeographicAreaFindManyArgs = {
                            where: {
                                AND: [
                                    { id: { in: authorizedAreas.map(a => a.id) } },
                                    flexibleWhere
                                ]
                            },
                            orderBy: { name: 'asc' }
                        };

                        if (select) {
                            queryOptions.select = select;
                        }

                        authorizedAreas = await this.prisma.geographicArea.findMany(queryOptions);
                    }

                    // Fetch and filter ancestors for context
                    const ancestors = await this.geographicAreaRepository.findAncestors(geographicAreaId);

                    // Filter ancestors by authorization if user has restrictions
                    let authorizedAncestors = ancestors;
                    if (hasGeographicRestrictions) {
                        const authorizedSet = new Set([...authorizedAreaIds, ...readOnlyAreaIds]);
                        authorizedAncestors = ancestors.filter(a => authorizedSet.has(a.id));
                    }

                    return [...authorizedAncestors, ...authorizedAreas];
                } else {
                    // No explicit filter - fetch from authorized top-level areas only
                    // Find which authorized areas are top-level (have no parent or parent is not authorized)
                    const allAuthorizedIds = [...effectiveAreaIds, ...readOnlyAreaIds];
                    const allAuthorizedAreas = await this.prisma.geographicArea.findMany({
                        where: { id: { in: allAuthorizedIds } },
                        include: { parent: true },
                    });

                    // Find top-level authorized areas (no parent or parent not in authorized set)
                    const authorizedSet = new Set(allAuthorizedIds);
                    const topLevelAuthorizedAreas = allAuthorizedAreas.filter(area =>
                        !area.parentGeographicAreaId || !authorizedSet.has(area.parentGeographicAreaId)
                    );


                    // Fetch children for each top-level authorized area
                    const areasWithChildren = await Promise.all(
                        topLevelAuthorizedAreas.map(async (topArea) => {
                            if (depth === 0) {
                                return [topArea];
                            }
                            // findWithDepth(parentId, depth) fetches children of parentId up to depth levels
                            // Note: findWithDepth has an off-by-one - depth=N fetches N+1 levels
                            // So to get depth levels, we need to call with depth-1
                            const fetchDepth = Math.max(0, depth - 1);
                            const children = await this.geographicAreaRepository.findWithDepth(topArea.id, fetchDepth);

                            // Flatten the nested structure
                            const flatChildren = this.flattenGeographicAreas(children);

                            // Filter children to only authorized
                            const allowedAreaIds = new Set(effectiveAreaIds);
                            const readOnlyIds = new Set(readOnlyAreaIds);
                            const authorizedChildren = flatChildren.filter(child =>
                                allowedAreaIds.has(child.id) || readOnlyIds.has(child.id)
                            );
                            return [topArea, ...authorizedChildren];
                        })
                    );

                    let flatAreas = areasWithChildren.flat();

                    // Apply flexible filter if provided
                    if (flexibleWhere) {
                        const queryOptions: Prisma.GeographicAreaFindManyArgs = {
                            where: {
                                AND: [
                                    { id: { in: flatAreas.map(a => a.id) } },
                                    flexibleWhere
                                ]
                            },
                            orderBy: { name: 'asc' }
                        };

                        if (select) {
                            queryOptions.select = select;
                        }

                        flatAreas = await this.prisma.geographicArea.findMany(queryOptions);
                    }

                    return flatAreas;
                }
            } else {
            // No restrictions - fetch normally
                const parentId = geographicAreaId || null;
                const nestedAreas = await this.geographicAreaRepository.findWithDepth(parentId, depth);

                // Flatten the nested structure
                areas = this.flattenGeographicAreas(nestedAreas);

                // Apply flexible filter if provided
                let filteredAreas = areas;
                if (flexibleWhere) {
                    const queryOptions: Prisma.GeographicAreaFindManyArgs = {
                        where: {
                            AND: [
                                { id: { in: areas.map(a => a.id) } },
                                flexibleWhere
                            ]
                        },
                        orderBy: { name: 'asc' }
                    };

                    if (select) {
                        queryOptions.select = select;
                    }

                    filteredAreas = await this.prisma.geographicArea.findMany(queryOptions);
                }

                if (geographicAreaId) {
                    const ancestors = await this.geographicAreaRepository.findAncestors(geographicAreaId);
                    return [...ancestors, ...filteredAreas];
                }

                return filteredAreas;
            }
        }

        if (!effectiveAreaIds) {
            // No geographic filter, fetch all areas with flexible filter
            const queryOptions: Prisma.GeographicAreaFindManyArgs = {
                where: flexibleWhere,
                orderBy: { name: 'asc' }
            };

            if (select) {
                queryOptions.select = select;
            }

            const areas = await this.prisma.geographicArea.findMany(queryOptions);

            // Add childCount if not using custom select
            if (!select) {
                return Promise.all(areas.map(async (area) => ({
                    ...area,
                    childCount: await this.geographicAreaRepository.countChildren(area.id),
                })));
            }

            return areas;
        }

        // When filtering by geographic area, include the selected area, its descendants, and ancestors
        const selectedArea = geographicAreaId ? await this.geographicAreaRepository.findById(geographicAreaId) : null;

        let allAreaIds: string[];
        if (selectedArea) {
            // Explicit filter: Get ancestors for navigation context
            const ancestors = await this.geographicAreaRepository.findAncestors(geographicAreaId!);

            // Filter ancestors by authorization if user has restrictions
            let ancestorIds = ancestors.map(a => a.id);
            if (hasGeographicRestrictions) {
                const authorizedSet = new Set([...authorizedAreaIds, ...readOnlyAreaIds]);
                ancestorIds = ancestorIds.filter(id => authorizedSet.has(id));
            }

            // Combine: selected area + descendants (from effectiveAreaIds) + direct ancestors ONLY
            // Do NOT include siblings or descendants of ancestors
            allAreaIds = [...new Set([...effectiveAreaIds, ...ancestorIds])];
        } else {
            // No explicit filter, but user has restrictions
            // Include authorized areas + read-only ancestors for navigation context
            allAreaIds = [...new Set([...effectiveAreaIds, ...readOnlyAreaIds])];
        }

        // Fetch all areas with flexible filter
        const whereClause = flexibleWhere
            ? { AND: [{ id: { in: allAreaIds } }, flexibleWhere] }
            : { id: { in: allAreaIds } };

        const queryOptions: Prisma.GeographicAreaFindManyArgs = {
            where: whereClause,
            orderBy: { name: 'asc' }
        };

        if (select) {
            queryOptions.select = select;
        } else {
            queryOptions.include = { parent: true };
        }

        const allAreas = await this.prisma.geographicArea.findMany(queryOptions);

        // Add childCount if not using custom select
        if (!select) {
            return Promise.all(allAreas.map(async (area) => ({
                ...area,
                childCount: await this.geographicAreaRepository.countChildren(area.id),
            })));
        }

        return allAreas;
    }
    /**
     * Helper method to recursively fetch children up to a specified depth
     * Applies geographic filtering and flexible filters at each level
     */
    private async fetchChildrenWithDepth(
        parentId: string,
        depth: number,
        effectiveAreaIds: string[] | undefined,
        flexibleWhere: Prisma.GeographicAreaWhereInput | undefined,
        select: Prisma.GeographicAreaSelect | undefined
    ): Promise<FlexibleAreaNode[]> {
        // Build where clause for children
        let whereClause: Prisma.GeographicAreaWhereInput = { parentGeographicAreaId: parentId };

        // Apply geographic filtering if needed
        if (effectiveAreaIds) {
            whereClause = {
                AND: [
                    whereClause,
                    { id: { in: effectiveAreaIds } }
                ]
            };
        }

        // Apply flexible filters if provided
        if (flexibleWhere) {
            whereClause = { AND: [whereClause, flexibleWhere] };
        }

        // Fetch children at this level
        const queryOptions: Prisma.GeographicAreaFindManyArgs = {
            where: whereClause,
            orderBy: { name: 'asc' }
        };

        if (select) {
            queryOptions.select = select;
        } else {
            queryOptions.include = { parent: true };
        }

        const children = await this.prisma.geographicArea.findMany(queryOptions);

        // Add childCount and recursively fetch deeper children if depth > 1
        const childrenWithData = await Promise.all(
            children.map(async (child) => {
                const childCount = await this.geographicAreaRepository.countChildren(child.id);

                // If depth > 1, recursively fetch grandchildren
                if (depth > 1) {
                    const grandchildren = await this.fetchChildrenWithDepth(
                        child.id,
                        depth - 1,
                        effectiveAreaIds,
                        flexibleWhere,
                        select
                    );
                    return {
                        ...child,
                        childCount,
                        children: grandchildren.length > 0 ? grandchildren : undefined
                    };
                }

                return {
                    ...child,
                    childCount
                };
            })
        );

        return childrenWithData;
    }

    /**
     * Get geographic areas with flexible filtering and customizable attribute selection (paginated)
     * Supports filter[name], filter[areaType], filter[parentGeographicAreaId] and fields parameter
     */
    async getAllGeographicAreasPaginatedFlexible(query: FlexibleGeographicAreaQuery): Promise<PaginatedResponse<GeographicArea>> {
        const {
            page,
            limit,
            geographicAreaId,
            depth,
            filter,
            fields,
            authorizedAreaIds = [],
            hasGeographicRestrictions = false,
            readOnlyAreaIds = []
        } = query;

        const { page: validPage, limit: validLimit } = PaginationHelper.validateAndNormalize({ page, limit });

        // Build flexible filter where clause
        const flexibleWhere = filter ? buildWhereClause<Prisma.GeographicAreaWhereInput>('geographicArea', filter) : undefined;

        // Build select clause for attribute selection
        let select: Prisma.GeographicAreaSelect | undefined = undefined;
        if (fields && fields.length > 0) {
            try {
                const validFields = getValidFieldNames('geographicArea');
                select = buildSelectClause<Prisma.GeographicAreaSelect>(fields, validFields);
            } catch (error) {
                throw new AppError('INVALID_FIELDS', (error as Error).message, 400);
            }
        }

        // If depth is specified, we need to paginate at the top level and then fetch children
        if (depth !== undefined) {
            // Determine effective geographic area IDs for filtering
            const effectiveAreaIds = await this.geographicFilteringService.getEffectiveGeographicAreaIds(
                geographicAreaId,
                authorizedAreaIds,
                hasGeographicRestrictions
            );

            // When geographicAreaId is provided, include the filtered area itself
            let filteredAreaItself: GeographicArea | null = null;
            if (geographicAreaId) {
                filteredAreaItself = await this.geographicAreaRepository.findById(geographicAreaId);
                if (!filteredAreaItself) {
                    throw new Error('Geographic area not found');
                }
            }

            // Build where clause for top-level areas (or children of filtered area)
            let whereClause: Prisma.GeographicAreaWhereInput;

            if (geographicAreaId) {
                // Fetching children of a specific area
                whereClause = { parentGeographicAreaId: geographicAreaId };
            } else {
                // Fetching top-level areas (null parent)
                whereClause = { parentGeographicAreaId: null };
            }

            // Apply geographic filtering if needed
            if (effectiveAreaIds) {
                // Include both authorized areas (FULL access) and read-only areas (ancestors)
                const allAccessibleAreaIds = hasGeographicRestrictions
                    ? [...new Set([...effectiveAreaIds, ...readOnlyAreaIds])]
                    : effectiveAreaIds;

                whereClause = {
                    AND: [
                        whereClause,
                        { id: { in: allAccessibleAreaIds } }
                    ]
                };
            }

            // Apply flexible filters if provided
            if (flexibleWhere) {
                whereClause = { AND: [whereClause, flexibleWhere] };
            }

            // Count total top-level areas matching the criteria
            const total = await this.prisma.geographicArea.count({ where: whereClause });

            // Fetch paginated top-level areas
            const queryOptions: Prisma.GeographicAreaFindManyArgs = {
                where: whereClause,
                skip: (validPage - 1) * validLimit,
                take: validLimit,
                orderBy: { name: 'asc' }
            };

            if (select) {
                queryOptions.select = select;
            } else {
                queryOptions.include = { parent: true };
            }

            const topLevelAreas = await this.prisma.geographicArea.findMany(queryOptions);

            // Prepare combined area IDs for child fetching (includes read-only ancestors)
            const allAccessibleAreaIds = (effectiveAreaIds && hasGeographicRestrictions)
                ? [...new Set([...effectiveAreaIds, ...readOnlyAreaIds])]
                : effectiveAreaIds;

            // For each top-level area, recursively fetch children up to depth
            const areasWithChildren = await Promise.all(
                topLevelAreas.map(async (area) => {
                    const childCount = await this.geographicAreaRepository.countChildren(area.id);

                    // If depth > 0, fetch children recursively
                    if (depth > 0) {
                        const children = await this.fetchChildrenWithDepth(area.id, depth, allAccessibleAreaIds, flexibleWhere, select);
                        return {
                            ...area,
                            childCount,
                            children: children.length > 0 ? children : undefined
                        };
                    }

                    return {
                        ...area,
                        childCount
                    };
                })
            );

            // If geographicAreaId was provided, prepend the filtered area itself with its children
            if (filteredAreaItself) {
                // Fetch ancestors for navigation context
                const ancestors = await this.geographicAreaRepository.findAncestors(geographicAreaId!);

                // Filter ancestors by authorization if user has restrictions
                let authorizedAncestors = ancestors;
                if (hasGeographicRestrictions) {
                    const authorizedSet = new Set([...authorizedAreaIds, ...readOnlyAreaIds]);
                    authorizedAncestors = ancestors.filter(a => authorizedSet.has(a.id));
                }

                // The filtered area itself should show the paginated children
                const filteredAreaWithChildren = {
                    ...filteredAreaItself,
                    children: areasWithChildren.length > 0 ? areasWithChildren : undefined
                };

                // Return ancestors + filtered area (with paginated children nested)
                return PaginationHelper.createResponse(
                    [...authorizedAncestors, filteredAreaWithChildren],
                    validPage,
                    validLimit,
                    total
                );
            }

            return PaginationHelper.createResponse(areasWithChildren, validPage, validLimit, total);
        }

        // Determine effective geographic area IDs
        const effectiveAreaIds = await this.geographicFilteringService.getEffectiveGeographicAreaIds(
            geographicAreaId,
            authorizedAreaIds,
            hasGeographicRestrictions
        );

        if (!effectiveAreaIds) {
            // No geographic filter, just apply flexible filters with pagination
            const whereClause = flexibleWhere || {};

            const queryOptions: Prisma.GeographicAreaFindManyArgs = {
                where: whereClause,
                skip: (validPage - 1) * validLimit,
                take: validLimit,
                orderBy: { name: 'asc' }
            };

            if (select) {
                queryOptions.select = select;
            }

            const [data, total] = await Promise.all([
                this.prisma.geographicArea.findMany(queryOptions),
                this.prisma.geographicArea.count({ where: whereClause })
            ]);

            // Add childCount if not using custom select
            if (!select) {
                const dataWithCount = await Promise.all(data.map(async (area) => ({
                    ...area,
                    childCount: await this.geographicAreaRepository.countChildren(area.id),
                })));
                return PaginationHelper.createResponse(dataWithCount, validPage, validLimit, total);
            }

            return PaginationHelper.createResponse(data, validPage, validLimit, total);
        }

        // When filtering by geographic area, include the selected area, its descendants, and ancestors
        const selectedArea = geographicAreaId ? await this.geographicAreaRepository.findById(geographicAreaId) : null;

        let allAreaIds: string[];
        if (selectedArea) {
            // Explicit filter: Get ancestors for navigation context
            const ancestors = await this.geographicAreaRepository.findAncestors(geographicAreaId!);

            // Filter ancestors by authorization if user has restrictions
            let ancestorIds = ancestors.map(a => a.id);
            if (hasGeographicRestrictions) {
                const authorizedSet = new Set([...authorizedAreaIds, ...readOnlyAreaIds]);
                ancestorIds = ancestorIds.filter(id => authorizedSet.has(id));
            }

            // Combine: selected area + descendants (from effectiveAreaIds) + direct ancestors ONLY
            // Do NOT include siblings or descendants of ancestors
            allAreaIds = [...new Set([...effectiveAreaIds, ...ancestorIds])];
        } else {
            // No explicit filter, but user has restrictions
            // Include authorized areas + read-only ancestors for navigation context
            allAreaIds = [...new Set([...effectiveAreaIds, ...readOnlyAreaIds])];
        }

        // Fetch all areas with flexible filter
        const whereClause = flexibleWhere
            ? { AND: [{ id: { in: allAreaIds } }, flexibleWhere] }
            : { id: { in: allAreaIds } };

        const queryOptions: Prisma.GeographicAreaFindManyArgs = {
            where: whereClause,
            orderBy: { name: 'asc' }
        };

        if (select) {
            queryOptions.select = select;
        } else {
            queryOptions.include = { parent: true };
        }

        const [allAreas, total] = await Promise.all([
            this.prisma.geographicArea.findMany(queryOptions),
            this.prisma.geographicArea.count({ where: whereClause })
        ]);

        // Add childCount if not using custom select
        let allAreasWithCount: GeographicArea[];
        if (!select) {
            allAreasWithCount = await Promise.all(allAreas.map(async (area) => ({
                ...area,
                childCount: await this.geographicAreaRepository.countChildren(area.id),
            })));
        } else {
            allAreasWithCount = allAreas;
        }

        // Apply pagination
        const skip = (validPage - 1) * validLimit;
        const paginatedAreas = allAreasWithCount.slice(skip, skip + validLimit);

        return PaginationHelper.createResponse(paginatedAreas, validPage, validLimit, total);
    }

    async getGeographicAreaById(id: string, userId?: string, userRole?: string): Promise<GeographicArea> {
        const area = await this.geographicAreaRepository.findById(id);
        if (!area) {
            throw new Error('Geographic area not found');
        }

        // Enforce geographic authorization if userId is provided
        if (userId) {
            // Administrator bypass
            if (userRole === 'ADMINISTRATOR') {
                return area;
            }

            // Validate authorization (includes read-only access to ancestors)
            const accessLevel = await this.geographicAuthorizationService.evaluateAccess(
                userId,
                id
            );

            if (accessLevel === AccessLevel.NONE) {
                await this.geographicAuthorizationService.logAuthorizationDenial(
                    userId,
                    'GEOGRAPHIC_AREA',
                    id,
                    'GET'
                );
                throw new AppError(
                    'GEOGRAPHIC_AUTHORIZATION_DENIED',
                    'You do not have permission to access this geographic area',
                    403
                );
            }
        }

        return area;
    }

    async createGeographicArea(
        data: CreateGeographicAreaInput,
        authorizedAreaIds: string[] = [],
        hasGeographicRestrictions: boolean = false
    ): Promise<GeographicArea> {
        if (!data.name || data.name.trim().length === 0) {
            throw new Error('Geographic area name is required');
        }

        if (!data.areaType) {
            throw new Error('Geographic area type is required');
        }

        // Validate parent exists if provided
        if (data.parentGeographicAreaId) {
            const parentExists = await this.geographicAreaRepository.exists(
                data.parentGeographicAreaId
            );
            if (!parentExists) {
                throw new Error('Parent geographic area not found');
            }

            // Validate user has access to parent area
            if (hasGeographicRestrictions && !authorizedAreaIds.includes(data.parentGeographicAreaId)) {
                throw new Error('GEOGRAPHIC_AUTHORIZATION_DENIED: You do not have permission to create geographic areas under this parent area');
            }
        } else {
            // Creating a top-level area (no parent)
            // Users with geographic restrictions cannot create top-level areas
            if (hasGeographicRestrictions) {
                throw new Error('GEOGRAPHIC_AUTHORIZATION_DENIED: You do not have permission to create top-level geographic areas');
            }
        }

        return this.geographicAreaRepository.create(data);
    }

    async updateGeographicArea(
        id: string,
        data: UpdateGeographicAreaInput,
        userId?: string,
        userRole?: string
    ): Promise<GeographicArea> {
        // Validate authorization by calling getGeographicAreaById (which enforces geographic authorization)
        // Note: For updates, we need FULL access, not just READ_ONLY
        await this.getGeographicAreaById(id, userId, userRole);

        // Additional check: For updates, READ_ONLY access is not sufficient
        if (userId && userRole !== 'ADMINISTRATOR') {
            const accessLevel = await this.geographicAuthorizationService.evaluateAccess(userId, id);
            if (accessLevel !== AccessLevel.FULL) {
                await this.geographicAuthorizationService.logAuthorizationDenial(
                    userId,
                    'GEOGRAPHIC_AREA',
                    id,
                    'PUT'
                );
                throw new AppError(
                    'GEOGRAPHIC_AUTHORIZATION_DENIED',
                    'You do not have permission to update this geographic area',
                    403
                );
            }
        }

        const existing = await this.geographicAreaRepository.findById(id);
        if (!existing) {
            throw new Error('Geographic area not found');
        }

        // Build update object - only include fields present in request
        const updateData: UpdateGeographicAreaInput = {};

        if ('name' in data) updateData.name = data.name;
        if ('areaType' in data) updateData.areaType = data.areaType;
        if ('version' in data) updateData.version = data.version;

        // Handle parentGeographicAreaId with explicit null check
        if ('parentGeographicAreaId' in data) {
            const parentId = data.parentGeographicAreaId;

            // Validate parent exists if provided (not null)
            if (parentId !== null && parentId !== undefined) {
                const parentExists = await this.geographicAreaRepository.exists(parentId);
                if (!parentExists) {
                    throw new Error('Parent geographic area not found');
                }

                // Validate user has access to the new parent area
                if (userId) {
                    const accessLevel = await this.geographicAuthorizationService.evaluateAccess(
                        userId,
                        parentId
                    );
                    if (accessLevel === AccessLevel.NONE) {
                        throw new AppError(
                            'GEOGRAPHIC_AUTHORIZATION_DENIED',
                            'You do not have permission to move this geographic area under the specified parent',
                            403
                        );
                    }
                }

                // Prevent setting parent to itself
                if (parentId === id) {
                    throw new Error('Geographic area cannot be its own parent');
                }

                // Prevent circular relationships (setting parent to a descendant)
                const isDescendant = await this.geographicAreaRepository.isDescendantOf(
                    parentId,
                    id
                );
                if (isDescendant) {
                    throw new Error('Cannot create circular parent-child relationship');
                }
            } else if (parentId === null) {
                // Clearing parent (making it a top-level area)
                // Users with geographic restrictions cannot create top-level areas
                if (userId && userRole !== 'ADMINISTRATOR') {
                    const hasRestrictions = await this.geographicAuthorizationService.hasGeographicRestrictions(userId);
                    if (hasRestrictions) {
                        throw new AppError(
                            'GEOGRAPHIC_AUTHORIZATION_DENIED',
                            'You do not have permission to make this a top-level geographic area',
                            403
                        );
                    }
                }
            }

            // Include in update (can be null to clear parent)
            updateData.parentGeographicAreaId = parentId;
        }

        try {
            return await this.geographicAreaRepository.update(id, updateData);
        } catch (error) {
            if (error instanceof Error && error.message === 'VERSION_CONFLICT') {
                throw new Error('VERSION_CONFLICT', { cause: error });
            }
            throw error;
        }
    }

    async deleteGeographicArea(
        id: string,
        userId?: string,
        userRole?: string
    ): Promise<void> {
        // Validate authorization by calling getGeographicAreaById (which enforces geographic authorization)
        // Note: For deletes, we need FULL access, not just READ_ONLY
        await this.getGeographicAreaById(id, userId, userRole);

        // Additional check: For deletes, READ_ONLY access is not sufficient
        if (userId && userRole !== 'ADMINISTRATOR') {
            const accessLevel = await this.geographicAuthorizationService.evaluateAccess(userId, id);
            if (accessLevel !== AccessLevel.FULL) {
                await this.geographicAuthorizationService.logAuthorizationDenial(
                    userId,
                    'GEOGRAPHIC_AREA',
                    id,
                    'DELETE'
                );
                throw new AppError(
                    'GEOGRAPHIC_AUTHORIZATION_DENIED',
                    'You do not have permission to delete this geographic area',
                    403
                );
            }
        }

        const existing = await this.geographicAreaRepository.findById(id);
        if (!existing) {
            throw new Error('Geographic area not found');
        }

        // Check for venue references
        const venueCount = await this.geographicAreaRepository.countVenueReferences(id);
        if (venueCount > 0) {
            throw new Error(
                `Cannot delete geographic area. It is referenced by ${venueCount} venue(s)`
            );
        }

        // Check for child geographic area references
        const childCount = await this.geographicAreaRepository.countChildReferences(id);
        if (childCount > 0) {
            throw new Error(
                `Cannot delete geographic area. It has ${childCount} child geographic area(s)`
            );
        }

        await this.geographicAreaRepository.delete(id);
    }

    async getChildren(id: string, userId?: string, userRole?: string, geographicAreaId?: string): Promise<GeographicArea[]> {
        // Validate authorization by calling getGeographicAreaById (which enforces geographic authorization)
        await this.getGeographicAreaById(id, userId, userRole);

        const children = await this.geographicAreaRepository.findChildren(id);

        // Apply authorization filtering for users with geographic restrictions
        let filteredChildren = children;
        if (userId && userRole !== 'ADMINISTRATOR') {
            const authInfo = await this.geographicAuthorizationService.getAuthorizationInfo(userId);

            if (authInfo.hasGeographicRestrictions) {
                // CRITICAL: Implement ancestral lineage filtering
                // Users should only see children that are in the direct ancestral lineage
                // of areas they have FULL access to

                // Get all areas the user has FULL access to (from authorizedAreaIds)
                const fullAccessAreaIds = authInfo.authorizedAreaIds;

                // For each FULL access area, get its complete ancestor chain
                const ancestralLineageIds = new Set<string>();

                for (const fullAccessAreaId of fullAccessAreaIds) {
                    const ancestors = await this.geographicAreaRepository.findAncestors(fullAccessAreaId);
                    ancestors.forEach(ancestor => ancestralLineageIds.add(ancestor.id));
                    // Also include the FULL access area itself
                    ancestralLineageIds.add(fullAccessAreaId);
                }

                // Filter children to only include those in the ancestral lineage
                // This ensures users maintain read-only access to their complete ancestral path
                filteredChildren = children.filter(child => ancestralLineageIds.has(child.id));
            }
        }

        // If a geographic area filter is active (global filter context), apply additional filtering
        // This is separate from authorization filtering and further narrows results
        if (geographicAreaId && geographicAreaId !== id) {
            // Check if the parent being expanded is an ancestor of the filtered area
            const filterAncestors = await this.geographicAreaRepository.findAncestors(geographicAreaId);
            const filterAncestorIds = new Set(filterAncestors.map(a => a.id));

            if (filterAncestorIds.has(id)) {
                // Parent is an ancestor of the filter (filter is below parent)
                // Only show children in the filtered area's lineage
                const ancestorIds = new Set(filterAncestors.map(a => a.id));
                ancestorIds.add(geographicAreaId); // Include the filtered area itself

                filteredChildren = filteredChildren.filter(child => ancestorIds.has(child.id));
            }
            // else: Parent is NOT an ancestor of the filter (filter is above parent or unrelated)
            // Return all children (they are all descendants of the filter)
        }

        return filteredChildren;
    }

    async getChildrenPaginated(
        id: string,
        page?: number,
        limit?: number,
        userId?: string,
        userRole?: string,
        geographicAreaId?: string
    ): Promise<PaginatedResponse<GeographicArea>> {
        // Validate authorization by calling getGeographicAreaById (which enforces geographic authorization)
        await this.getGeographicAreaById(id, userId, userRole);

        const { page: validPage, limit: validLimit } = PaginationHelper.validateAndNormalize({ page, limit });

        // Get all children first
        const allChildren = await this.geographicAreaRepository.findChildren(id);

        // Apply authorization filtering for users with geographic restrictions
        let filteredChildren = allChildren;
        if (userId && userRole !== 'ADMINISTRATOR') {
            const authInfo = await this.geographicAuthorizationService.getAuthorizationInfo(userId);

            if (authInfo.hasGeographicRestrictions) {
                // CRITICAL: Implement ancestral lineage filtering
                // Users should only see children that are in the direct ancestral lineage
                // of areas they have FULL access to

                // Get all areas the user has FULL access to (from authorizedAreaIds)
                const fullAccessAreaIds = authInfo.authorizedAreaIds;

                // For each FULL access area, get its complete ancestor chain
                const ancestralLineageIds = new Set<string>();

                for (const fullAccessAreaId of fullAccessAreaIds) {
                    const ancestors = await this.geographicAreaRepository.findAncestors(fullAccessAreaId);
                    ancestors.forEach(ancestor => ancestralLineageIds.add(ancestor.id));
                    // Also include the FULL access area itself
                    ancestralLineageIds.add(fullAccessAreaId);
                }

                // Filter children to only include those in the ancestral lineage
                // This ensures users maintain read-only access to their complete ancestral path
                filteredChildren = allChildren.filter(child => ancestralLineageIds.has(child.id));
            }
        }

        // If a geographic area filter is active (global filter context), apply additional filtering
        // This is separate from authorization filtering and further narrows results
        if (geographicAreaId && geographicAreaId !== id) {
            // Check if the parent being expanded is an ancestor of the filtered area
            const filterAncestors = await this.geographicAreaRepository.findAncestors(geographicAreaId);
            const filterAncestorIds = new Set(filterAncestors.map(a => a.id));

            if (filterAncestorIds.has(id)) {
                // Parent is an ancestor of the filter (filter is below parent)
                // Only show children in the filtered area's lineage
                const ancestorIds = new Set(filterAncestors.map(a => a.id));
                ancestorIds.add(geographicAreaId); // Include the filtered area itself

                filteredChildren = filteredChildren.filter(child => ancestorIds.has(child.id));
            }
            // else: Parent is NOT an ancestor of the filter (filter is above parent or unrelated)
            // Return all children (they are all descendants of the filter)
        }

        // Apply pagination
        const total = filteredChildren.length;
        const skip = (validPage - 1) * validLimit;
        const paginatedChildren = filteredChildren.slice(skip, skip + validLimit);

        return PaginationHelper.createResponse(paginatedChildren, validPage, validLimit, total);
    }

    /**
     * Get batch ancestors for multiple geographic areas.
     * Returns a simplified parent map where each area ID maps to its parent ID.
     * Clients can traverse the hierarchy by following parent IDs.
     * 
     * @param areaIds - Array of geographic area IDs (min 1, max 100)
     * @param userId - Optional user ID for authorization filtering
     * @param userRole - Optional user role for authorization bypass
     * @returns Map of area ID to parent ID (e.g., { "area-1": "parent-1", "parent-1": null })
     */
    async getBatchAncestors(
        areaIds: string[],
        userId?: string,
        userRole?: string
    ): Promise<Record<string, string | null>> {
        // Validate array length (min 1, max 100)
        if (areaIds.length < 1 || areaIds.length > 100) {
            throw new AppError(
                'VALIDATION_ERROR',
                'Must provide between 1 and 100 area IDs',
                400
            );
        }

        // Validate all IDs are valid UUIDs (basic format check)
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        for (const areaId of areaIds) {
            if (!uuidRegex.test(areaId)) {
                throw new AppError(
                    'VALIDATION_ERROR',
                    `Invalid UUID format: ${areaId}`,
                    400
                );
            }
        }

        // Call repository method to fetch batch ancestors (returns parent map)
        const parentMap = await this.geographicAreaRepository.findBatchAncestors(areaIds);

        // Apply geographic authorization filtering if user is not an administrator
        if (userId && userRole !== 'ADMINISTRATOR') {
            const authInfo = await this.geographicAuthorizationService.getAuthorizationInfo(userId);

            if (authInfo.hasGeographicRestrictions) {
                // Filter parent map to only include authorized areas
                const filteredResult: Record<string, string | null> = {};
                const authorizedSet = new Set([...authInfo.authorizedAreaIds, ...authInfo.readOnlyAreaIds]);

                for (const [areaId, parentId] of Object.entries(parentMap)) {
                    // Only include this entry if the area itself is authorized
                    if (authorizedSet.has(areaId)) {
                        // If parent is not authorized, set to null (appears as root)
                        filteredResult[areaId] = parentId && authorizedSet.has(parentId) ? parentId : null;
                    }
                }

                return filteredResult;
            }
        }

        return parentMap;
    }

    /**
     * Fetches a geographic area and its ancestors, ordered from closest to most distant.
     * Areas that the user is not authorized to see are left out.
     */
    async getLineage(id: string, userId?: string, userRole?: string): Promise<GeographicArea[]> {
        const parents = await this.getBatchAncestors([id], userId, userRole);

        const ids: string[] = [];
        for (let next: string | null = id; next && next in parents && !ids.includes(next); next = parents[next]) {
            ids.push(next);
        }
        if (ids.length === 0) return [];

        const details = await this.getBatchDetails(ids, userId, userRole);
        return ids.filter((areaId) => areaId in details).map((areaId) => details[areaId]);
    }

    /**
     * Fetches complete entity details for multiple geographic areas in a single optimized request.
     * Complements getBatchAncestors by providing full geographic area objects after ancestor IDs are obtained.
     * 
     * @param areaIds - Array of geographic area IDs (min 1, max 100)
     * @param userId - Optional user ID for authorization filtering
     * @param userRole - Optional user role for authorization bypass
     * @returns Map of area ID to complete geographic area object with childCount
     */
    async getBatchDetails(
        areaIds: string[],
        userId?: string,
        userRole?: string
    ): Promise<Record<string, GeographicArea & { childCount: number }>> {
        // Validate array length (min 1, max 100)
        if (areaIds.length < 1 || areaIds.length > 100) {
            throw new AppError(
                'VALIDATION_ERROR',
                'Must provide between 1 and 100 area IDs',
                400
            );
        }

        // Validate all IDs are valid UUIDs (basic format check)
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        for (const areaId of areaIds) {
            if (!uuidRegex.test(areaId)) {
                throw new AppError(
                    'VALIDATION_ERROR',
                    `Invalid UUID format: ${areaId}`,
                    400
                );
            }
        }

        // Call repository method to fetch batch details
        const detailsMap = await this.geographicAreaRepository.findBatchDetails(areaIds);

        // Apply geographic authorization filtering if user is not an administrator
        if (userId && userRole !== 'ADMINISTRATOR') {
            const authInfo = await this.geographicAuthorizationService.getAuthorizationInfo(userId);

            if (authInfo.hasGeographicRestrictions) {
                // Filter details map to only include authorized areas
                const filteredResult: Record<string, GeographicArea & { childCount: number }> = {};
                const authorizedSet = new Set([...authInfo.authorizedAreaIds, ...authInfo.readOnlyAreaIds]);

                for (const [areaId, areaData] of Object.entries(detailsMap)) {
                    // Only include this entry if the area is authorized
                    if (authorizedSet.has(areaId)) {
                        filteredResult[areaId] = areaData;
                    }
                }

                return filteredResult;
            }
        }

        return detailsMap;
    }

    async getVenues(id: string, userId?: string, userRole?: string) {
        // Validate authorization by calling getGeographicAreaById (which enforces geographic authorization)
        await this.getGeographicAreaById(id, userId, userRole);

        // Get all descendant IDs including the area itself
        const descendantIds = await this.geographicAreaRepository.findBatchDescendants([id]);
        let areaIds = [id, ...descendantIds];

        // Filter out denied areas if user has geographic restrictions
        if (userId && userRole !== 'ADMINISTRATOR') {
            const authInfo = await this.geographicAuthorizationService.getAuthorizationInfo(userId);

            if (authInfo.hasGeographicRestrictions) {
                // Only include areas that are in the authorized list
                areaIds = areaIds.filter(areaId => authInfo.authorizedAreaIds.includes(areaId));
            }
        }

        // Get all venues in authorized areas only
        return this.prisma.venue.findMany({
            where: { geographicAreaId: { in: areaIds } },
            orderBy: { name: 'asc' },
        });
    }

    async getStatistics(id: string, userId?: string, userRole?: string): Promise<GeographicAreaStatistics> {
        // Validate authorization by calling getGeographicAreaById (which enforces geographic authorization)
        await this.getGeographicAreaById(id, userId, userRole);

        // Get all descendant IDs including the area itself
        const descendantIds = await this.geographicAreaRepository.findBatchDescendants([id]);
        let areaIds = [id, ...descendantIds];

        // Filter out denied areas if user has geographic restrictions
        if (userId && userRole !== 'ADMINISTRATOR') {
            const authInfo = await this.geographicAuthorizationService.getAuthorizationInfo(userId);

            if (authInfo.hasGeographicRestrictions) {
                // Only include areas that are in the authorized list
                areaIds = areaIds.filter(areaId => authInfo.authorizedAreaIds.includes(areaId));
            }
        }

        // Get all venues in authorized areas only
        const venues = await this.prisma.venue.findMany({
            where: { geographicAreaId: { in: areaIds } },
            select: { id: true },
        });

        // Count activities and living participants by their current venue, leaving out those that have moved away
        const currentlyHere = { venueView: { geographicAreaId: { in: areaIds } } };
        const totalActivities = await this.prisma.activity.count({ where: currentlyHere });
        const activeActivities = await this.prisma.activity.count({
            where: { status: { in: ['ACTIVE'] }, ...currentlyHere },
        });
        const totalParticipants = await this.prisma.participant.count({
            where: { ...livingFilter(), ...currentlyHere },
        });

        return {
            totalActivities,
            totalParticipants,
            totalVenues: venues.length,
            activeActivities,
        };
    }

    async exportGeographicAreasToCSV(): Promise<string> {
        // Get all geographic areas
        const areas = await this.geographicAreaRepository.findAll();

        // Define CSV columns
        const columns = [
            'id',
            'name',
            'areaType',
            'parentGeographicAreaId',
            'parentGeographicAreaName',
            'createdAt',
            'updatedAt'
        ];

        // Transform geographic areas to CSV format
        const data = areas.map(a => ({
            id: a.id,
            name: a.name,
            areaType: a.areaType,
            parentGeographicAreaId: a.parentGeographicAreaId || '',
            parentGeographicAreaName: (a).parent?.name || '',
            createdAt: formatDateForCSV(a.createdAt),
            updatedAt: formatDateForCSV(a.updatedAt)
        }));

        return generateCSV({ columns, data });
    }

    async importGeographicAreasFromCSV(fileBuffer: Buffer): Promise<ImportResult> {
        // Parse CSV
        let records: Record<string, string>[];
        try {
            records = parseCSV(fileBuffer);
        } catch (error) {
            throw new Error(`Invalid CSV format: ${error instanceof Error ? error.message : 'Unknown error'}`, { cause: error });
        }

        const result: ImportResult = {
            totalRows: records.length,
            successCount: 0,
            failureCount: 0,
            errors: []
        };

        // Process each record
        for (let i = 0; i < records.length; i++) {
            const record = records[i];
            const rowNumber = i + 2; // +2 for header row and 0-based index

            try {
                // Validate record
                const validated = GeographicAreaImportSchema.parse(record);

                // Create or update
                if (validated.id) {
                    // Update existing geographic area
                    await this.updateGeographicArea(validated.id, {
                        name: validated.name,
                        areaType: validated.areaType,
                        parentGeographicAreaId: validated.parentGeographicAreaId
                    });
                } else {
                    // Create new geographic area
                    await this.createGeographicArea({
                        name: validated.name,
                        areaType: validated.areaType,
                        parentGeographicAreaId: validated.parentGeographicAreaId
                    });
                }

                result.successCount++;
            } catch (error) {
                result.failureCount++;
                const errorMessages: string[] = [];

                if (error instanceof Error) {
                    errorMessages.push(error.message);
                } else if (typeof error === 'object' && error !== null && 'issues' in error) {
                    // Zod validation error
                    const zodError = error as { issues: Array<{ message: string }> };
                    errorMessages.push(...zodError.issues.map((e) => e.message));
                } else {
                    errorMessages.push('Unknown error');
                }

                result.errors.push({
                    row: rowNumber,
                    data: record,
                    errors: errorMessages
                });
            }
        }

        return result;
    }
}
