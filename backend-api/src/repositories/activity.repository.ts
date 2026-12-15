import { PrismaClient, Activity, ActivityStatus } from '@prisma/client';
import { calculateReferenceDate, buildAgeCohortFilter, AgeCohort } from '../utils/age-cohort.utils';
import { ACTIVITY_SORT, buildOrderBy, ListSort } from '../utils/list-sort';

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
  name?: string;
  /** The rows that meet the column filters of the list. */
  columnWhere?: unknown;
  /** By default, list the most recently updated first, as when filtering by the last update. */
  recentlyUpdatedFirst?: boolean;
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
    select?: any,
    sort?: ListSort
  ): Promise<{ data: any[]; total: number }> {
    const skip = (page - 1) * limit;

    // Build where clause
    const where: any = {};
    const andConditions: any[] = [];

    // Name filter (high-cardinality text field with partial matching)
    if (filters.name) {
      andConditions.push({
        name: {
          contains: filters.name,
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

    if (filters.columnWhere) {
      andConditions.push(filters.columnWhere);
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

      const cohortCondition = buildAgeCohortFilter(filters.ageCohorts as AgeCohort[], referenceDate);

      // Check if we already have an assignments filter
      const existingAssignmentsCondition = andConditions.find(
        cond => cond.assignments?.some
      );

      if (existingAssignmentsCondition) {
        // Merge with existing assignments filter
        existingAssignmentsCondition.assignments.some.participant = cohortCondition;
      } else {
        // Add new assignments filter
        andConditions.push({
          assignments: {
            some: {
              participant: cohortCondition
            }
          }
        });
      }
    }

    // Geographic area filter (by the area of the activity's current venue, not of earlier ones)
    if (filters.geographicAreaIds) {
      andConditions.push({ venueView: { geographicAreaId: { in: filters.geographicAreaIds } } });
    }

    // Apply all conditions with AND logic
    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    // When filtering by the last update, the default order is the most recently updated first
    const orderBy = !sort && filters.recentlyUpdatedFirst
      ? [{ updatedAt: 'desc' as const }, ...ACTIVITY_SORT.tieBreakers]
      : buildOrderBy(ACTIVITY_SORT, sort);

    const queryOptions: any = {
      where,
      skip,
      take: limit,
      orderBy,
    };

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

    const [data, total] = await Promise.all([
      this.prisma.activity.findMany(queryOptions),
      this.prisma.activity.count({ where }),
    ]);

    return { data, total };
  }
}
