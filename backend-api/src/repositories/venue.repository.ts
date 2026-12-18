import { PrismaClient, Venue, VenueType, Prisma } from '@prisma/client';

/** A venue with its geographic area, as a list shows it. */
export type VenueWithArea = Prisma.VenueGetPayload<{ include: { geographicArea: true } }>;
import { buildOrderBy, ListSort, VENUE_SORT } from '../utils/list-sort';

export interface CreateVenueData {
  name: string;
  address: string;
  geographicAreaId: string;
  latitude?: number;
  longitude?: number;
  venueType?: VenueType;
}

export interface UpdateVenueData {
  name?: string;
  address?: string;
  geographicAreaId?: string;
  latitude?: number | null;
  longitude?: number | null;
  venueType?: VenueType | null;
  version?: number;
}

export class VenueRepository {
  constructor(private prisma: PrismaClient) {}

  async findAll(): Promise<Venue[]> {
    return this.prisma.venue.findMany({
      orderBy: { name: 'asc' },
      include: {
        geographicArea: true,
      },
    });
  }

  async findAllPaginated(
    page: number,
    limit: number,
    where?: Prisma.VenueWhereInput,
    select?: Prisma.VenueSelect,
    sort?: ListSort
  ): Promise<{ data: VenueWithArea[]; total: number }> {
    const skip = (page - 1) * limit;

    const queryOptions: Prisma.VenueFindManyArgs = {
      where,
      skip,
      take: limit,
      orderBy: buildOrderBy(VENUE_SORT, sort),
    };

    if (select) {
      queryOptions.select = select;
    } else {
      queryOptions.include = {
        geographicArea: true,
      };
    }

    const [data, total] = await Promise.all([
      this.prisma.venue.findMany(queryOptions),
      this.prisma.venue.count({ where }),
    ]);

    // Whether the area or only the selected fields are loaded is decided above, at runtime
    return { data: data as VenueWithArea[], total };
  }

  async findById(id: string): Promise<Venue | null> {
    return this.prisma.venue.findUnique({
      where: { id },
      include: {
        geographicArea: true,
      },
    });
  }

  async search(query: string): Promise<Venue[]> {
    return this.prisma.venue.findMany({
      where: {
        OR: [
          { name: { contains: query, mode: 'insensitive' } },
          { address: { contains: query, mode: 'insensitive' } },
        ],
      },
      orderBy: { name: 'asc' },
      include: {
        geographicArea: true,
      },
    });
  }

  async create(data: CreateVenueData): Promise<Venue> {
    return this.prisma.venue.create({
      data,
      include: {
        geographicArea: true,
      },
    });
  }

  async update(id: string, data: UpdateVenueData): Promise<Venue> {
    const { version, ...updateData } = data;

    // If version is provided, check for conflicts
    if (version !== undefined) {
      const current = await this.prisma.venue.findUnique({
        where: { id },
        select: { version: true },
      });

      if (!current) {
        throw new Error('Venue not found');
      }

      if (current.version !== version) {
        throw new Error('VERSION_CONFLICT');
      }
    }

    return this.prisma.venue.update({
      where: { id },
      data: {
        ...updateData,
        version: { increment: 1 },
      },
      include: {
        geographicArea: true,
      },
    });
  }

  async delete(id: string): Promise<Venue> {
    return this.prisma.venue.delete({
      where: { id },
    });
  }

  async findActivities(venueId: string) {
    return this.prisma.activity.findMany({
      where: {
        activityVenueHistory: {
          some: {
            venueId,
          },
        },
      },
      include: {
        activityType: true,
      },
      orderBy: { startDate: 'desc' },
    });
  }

  async findParticipants(venueId: string) {
    // Get all participants with their address history and populations
    const participants = await this.prisma.participant.findMany({
      include: {
        addressHistory: {
          // An undated address is the oldest one; PostgreSQL would otherwise sort it first
          orderBy: { effectiveFrom: { sort: 'desc', nulls: 'last' } },
        },
        participantPopulations: {
          include: {
            population: {
              select: { id: true, name: true }
            }
          }
        }
      },
      orderBy: { name: 'asc' },
    });

    // Filter to only those whose most recent (current) address is at this venue
    const currentResidents = participants.filter(p => {
      if (p.addressHistory.length === 0) return false;
      const mostRecentAddress = p.addressHistory[0]; // Already sorted latest first
      return mostRecentAddress.venueId === venueId;
    });

    // Remove the addressHistory from the response but keep participantPopulations for transformation
    return currentResidents.map(({ addressHistory, ...participant }) => participant);
  }

  async countActivityReferences(venueId: string): Promise<number> {
    return this.prisma.activityVenueHistory.count({
      where: { venueId },
    });
  }

  async countParticipantReferences(venueId: string): Promise<number> {
    return this.prisma.participantAddressHistory.count({
      where: { venueId },
    });
  }

  async exists(id: string): Promise<boolean> {
    const count = await this.prisma.venue.count({
      where: { id },
    });
    return count > 0;
  }

  async findByGeographicAreaIds(areaIds: string[], searchWhere?: Prisma.VenueWhereInput): Promise<Venue[]> {
    const where: Prisma.VenueWhereInput = {
      geographicAreaId: { in: areaIds },
      ...searchWhere
    };

    return this.prisma.venue.findMany({
      where,
      orderBy: { name: 'asc' },
      include: {
        geographicArea: true,
      },
    });
  }

  async findByGeographicAreaIdsPaginated(
    areaIds: string[],
    page: number,
    limit: number,
    searchWhere?: Prisma.VenueWhereInput,
    select?: Prisma.VenueSelect,
    sort?: ListSort
  ): Promise<{ data: VenueWithArea[]; total: number }> {
    // AND, so that a filter on the area cannot replace the areas the user is confined to.
    const where = { AND: [{ geographicAreaId: { in: areaIds } }, searchWhere ?? {}] };
    return this.findAllPaginated(page, limit, where, select, sort);
  }
}
