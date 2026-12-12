import { Prisma, PrismaClient, Activity, ActivityStatus } from '@prisma/client';
import { calculateReferenceDate, convertCohortToDateRange, AgeCohort } from '../utils/age-cohort.utils';

export interface CreateActivityData {
  name: string;
  activityTypeId: string;
  startDate: Date;
  endDate?: Date;
  status?: ActivityStatus;
}

export interface UpdateActivityData {
  name?: string;
  activityTypeId?: string;
  startDate?: Date;
  endDate?: Date | null;
  status?: ActivityStatus;
  version?: number;
}

export interface ActivityFilters {
  activityTypeIds?: string[];
  activityCategoryIds?: string[];
  status?: ActivityStatus[];
  populationIds?: string[];
  startDate?: Date;
  endDate?: Date;
  geographicAreaIds?: string[];
  roleIds?: string[];
  ageCohorts?: string[];
}

export class ActivityRepository {
  constructor(private prisma: PrismaClient) {}

  async findAll(): Promise<Activity[]> {
    return this.prisma.activity.findMany({
      orderBy: { startDate: 'desc' },
      include: {
        activityType: {
          include: {
            activityCategory: true,
          },
        },
      },
    });
  }

  async findAllPaginated(page: number, limit: number): Promise<{ data: Activity[]; total: number }> {
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      this.prisma.activity.findMany({
        skip,
        take: limit,
        orderBy: { startDate: 'desc' },
        include: {
          activityType: {
            include: {
              activityCategory: true,
            },
          },
        },
      }),
      this.prisma.activity.count(),
    ]);

    return { data, total };
  }

  async findById(id: string): Promise<Activity | null> {
    return this.prisma.activity.findUnique({
      where: { id },
      include: {
        activityType: {
          include: {
            activityCategory: true,
          },
        },
      },
    });
  }

  async findByType(activityTypeId: string): Promise<Activity[]> {
    return this.prisma.activity.findMany({
      where: { activityTypeId },
      orderBy: { startDate: 'desc' },
      include: {
        activityType: {
          include: {
            activityCategory: true,
          },
        },
      },
    });
  }

  async findByStatus(status: ActivityStatus): Promise<Activity[]> {
    return this.prisma.activity.findMany({
      where: { status },
      orderBy: { startDate: 'desc' },
      include: {
        activityType: {
          include: {
            activityCategory: true,
          },
        },
      },
    });
  }

  async create(data: CreateActivityData): Promise<Activity> {
    return this.prisma.activity.create({
      data,
      include: {
        activityType: {
          include: {
            activityCategory: true,
          },
        },
      },
    });
  }

  async update(id: string, data: UpdateActivityData): Promise<Activity> {
    const { version, ...updateData } = data;

    // If version is provided, check for conflicts
    if (version !== undefined) {
      const current = await this.prisma.activity.findUnique({
        where: { id },
        select: { version: true },
      });

      if (!current) {
        throw new Error('Activity not found');
      }

      if (current.version !== version) {
        throw new Error('VERSION_CONFLICT');
      }
    }

    return this.prisma.activity.update({
      where: { id },
      data: {
        ...updateData,
        version: { increment: 1 },
      },
      include: {
        activityType: {
          include: {
            activityCategory: true,
          },
        },
      },
    });
  }

  async delete(id: string): Promise<Activity> {
    return this.prisma.activity.delete({
      where: { id },
    });
  }

  async exists(id: string): Promise<boolean> {
    const count = await this.prisma.activity.count({
      where: { id },
    });
    return count > 0;
  }

  async findWithFilters(
    filters: ActivityFilters,
    page: number,
    limit: number,
    select?: any
  ): Promise<{ data: any[]; total: number }> {
    const skip = (page - 1) * limit;

    // Build where clause
    const where: any = {};
    const andConditions: any[] = [];

    // Name filter (high-cardinality text field with partial matching)
    if ((filters as any).name) {
      andConditions.push({
        name: {
          contains: (filters as any).name,
          mode: 'insensitive'
        }
      });
    }

    // Activity type filter (OR logic within dimension)
    if (filters.activityTypeIds && filters.activityTypeIds.length > 0) {
      andConditions.push({ activityTypeId: { in: filters.activityTypeIds } });
    }

    // Activity category filter (OR logic within dimension)
    if (filters.activityCategoryIds && filters.activityCategoryIds.length > 0) {
      andConditions.push({
        activityType: {
          activityCategoryId: { in: filters.activityCategoryIds }
        }
      });
    }

    // Status filter (OR logic within dimension)
    if (filters.status && filters.status.length > 0) {
      andConditions.push({ status: { in: filters.status } });
    }

    // Date range filter: activities active during the specified period
    // Uses interval overlap algorithm: activity overlaps with filter range if
    // activity.startDate <= filter.endDate AND (activity.endDate >= filter.startDate OR activity.endDate IS NULL)

    if (filters.startDate && filters.endDate) {
      // Both dates provided: find activities that overlap with the range
      // Activity starts on or before the filter end date
      andConditions.push({ startDate: { lte: filters.endDate } });

    // Activity ends on or after the filter start date (or is ongoing)
      andConditions.push({
        OR: [
          { endDate: { gte: filters.startDate } },
          { endDate: null }
        ]
      });
    } else if (filters.startDate) {
      // Only start date provided: activities that end on or after this date (or are ongoing)
      andConditions.push({
        OR: [
          { endDate: { gte: filters.startDate } },
          { endDate: null }
        ]
      });
    } else if (filters.endDate) {
      // Only end date provided: activities that start on or before this date
      andConditions.push({ startDate: { lte: filters.endDate } });
    }

    // Updated At filter (flexible date-range filtering with comparison operators)
    if ((filters as any).updatedAt) {
      const updatedAtFilter = (filters as any).updatedAt;
      const updatedAtCondition: any = {};

      if (updatedAtFilter.lte) {
        updatedAtCondition.lte = new Date(updatedAtFilter.lte);
      }
      if (updatedAtFilter.lt) {
        updatedAtCondition.lt = new Date(updatedAtFilter.lt);
      }
      if (updatedAtFilter.gte) {
        updatedAtCondition.gte = new Date(updatedAtFilter.gte);
      }
      if (updatedAtFilter.gt) {
        updatedAtCondition.gt = new Date(updatedAtFilter.gt);
      }

      if (Object.keys(updatedAtCondition).length > 0) {
        andConditions.push({ updatedAt: updatedAtCondition });
      }
    }

    // Population filter (activities with at least one participant in specified populations)
    if (filters.populationIds && filters.populationIds.length > 0) {
      andConditions.push({
        assignments: {
          some: {
            participant: {
              participantPopulations: {
                some: {
                  populationId: { in: filters.populationIds }
                }
              }
            }
          }
        }
      });
    }

    // Role filter (activities with at least one participant having specified roles)
    if (filters.roleIds && filters.roleIds.length > 0) {
      // Check if we already have an assignments filter from population
      const existingAssignmentsCondition = andConditions.find(
        cond => cond.assignments?.some
      );

      if (existingAssignmentsCondition) {
        // Merge with existing assignments filter
        existingAssignmentsCondition.assignments.some.roleId = { in: filters.roleIds };
      } else {
        // Add new assignments filter
        andConditions.push({
          assignments: {
            some: {
              roleId: { in: filters.roleIds }
            }
          }
        });
      }
    }

    // Age cohort filter (activities with at least one participant in specified age cohorts)
    if (filters.ageCohorts && filters.ageCohorts.length > 0) {
      // Calculate reference date for age cohort filtering
      const referenceDate = calculateReferenceDate(
        new Date(),
        null, // Conservative: use single reference date for all activities
        filters.endDate || null
      );

      // Convert cohorts to date range conditions
      const cohortConditions = filters.ageCohorts.map(cohortName => {
        const cohort = cohortName as AgeCohort;

        if (cohort === AgeCohort.UNKNOWN) {
          return { dateOfBirth: null };
        }

        const range = convertCohortToDateRange(cohort, referenceDate);
        if (!range) {
          return { dateOfBirth: null };
        }

        const condition: any = {};

        if (range.min && range.max) {
          // Range with both boundaries
          return {
            AND: [
              { dateOfBirth: { gte: range.min } },
              { dateOfBirth: { lt: range.max } },
            ],
          };
        } else if (range.min) {
          // Only minimum boundary (Child cohort)
          condition.gte = range.min;
        } else if (range.max) {
          // Only maximum boundary (Adult cohort)
          condition.lt = range.max;
        }

        return { dateOfBirth: condition };
      });

      // Check if we already have an assignments filter
      const existingAssignmentsCondition = andConditions.find(
        cond => cond.assignments?.some
      );

      if (existingAssignmentsCondition) {
        // Merge with existing assignments filter
        existingAssignmentsCondition.assignments.some.participant = {
          OR: cohortConditions
        };
      } else {
        // Add new assignments filter
        andConditions.push({
          assignments: {
            some: {
              participant: {
                OR: cohortConditions
              }
            }
          }
        });
      }
    }

    // Geographic area filter (activities that were ever at a venue in the specified areas; narrowed down to
    // their current venue below, which a Prisma filter cannot express)
    if (filters.geographicAreaIds) {
      andConditions.push({
        activityVenueHistory: {
          some: {
            venue: {
              geographicAreaId: { in: filters.geographicAreaIds }
            }
          }
        }
      });
    }

    // Apply all conditions with AND logic
    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    // Determine ordering: use updatedAt descending when updatedAt filter is active, otherwise startDate descending
    const orderBy = (filters as any).updatedAt
      ? { updatedAt: 'desc' as const }
      : { startDate: 'desc' as const };

    // Determine if we need DISTINCT (when role or age cohort filters are present)
    const needsDistinct = !!(filters.roleIds || filters.ageCohorts || filters.populationIds);

    const queryOptions: any = {
      where,
      skip,
      take: limit,
      orderBy,
    };

    // Add DISTINCT when filtering by participant-related criteria to avoid duplicates
    if (needsDistinct) {
      queryOptions.distinct = ['id'];
    }

    if (select) {
      queryOptions.select = select;
    } else {
      queryOptions.include = {
        activityType: {
          include: {
            activityCategory: true,
          },
        },
      };
    }

    if (filters.geographicAreaIds) {
      const ids = await this.idsCurrentlyInAreas(where, orderBy, filters.geographicAreaIds);
      const pageIds = ids.slice(skip, skip + limit);
      const pageOptions: any = select ? { select: { ...select, id: true } } : { include: queryOptions.include };
      const data: Array<{ id: string }> = await this.prisma.activity.findMany({
        ...pageOptions,
        where: { id: { in: pageIds } },
      });
      const position = new Map(pageIds.map((id, index) => [id, index]));
      data.sort((a, b) => position.get(a.id)! - position.get(b.id)!);
      return { data, total: ids.length };
    }

    const [data, total] = await Promise.all([
      this.prisma.activity.findMany(queryOptions),
      this.prisma.activity.count({ where }),
    ]);

    return { data, total };
  }

  /** IDs, in order, of the matching activities whose current venue is in one of the areas. */
  private async idsCurrentlyInAreas(
    where: Prisma.ActivityWhereInput,
    orderBy: Prisma.ActivityOrderByWithRelationInput,
    areaIds: string[]
  ): Promise<string[]> {
    const areas = new Set(areaIds);
    const candidates = await this.prisma.activity.findMany({
      where,
      orderBy: [orderBy, { id: 'asc' }], // a stable order, so that pages do not overlap
      select: {
        id: true,
        activityVenueHistory: {
          orderBy: { effectiveFrom: { sort: 'desc', nulls: 'last' } },
          take: 1,
          select: { venue: { select: { geographicAreaId: true } } },
        },
      },
    });
    return candidates
      .filter(({ activityVenueHistory: [current] }) => current && areas.has(current.venue.geographicAreaId))
      .map(({ id }) => id);
  }
}
