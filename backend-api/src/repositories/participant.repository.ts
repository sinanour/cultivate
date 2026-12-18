import { PrismaClient, Participant, Prisma } from '@prisma/client';

/** A participant with the populations a list shows. */
export type ParticipantWithPopulationNames = Prisma.ParticipantGetPayload<{
  include: { participantPopulations: { include: { population: { select: { id: true; name: true } } } } };
}>;
import { buildOrderBy, ListSort, PARTICIPANT_SORT } from '../utils/list-sort';

export interface CreateParticipantData {
  name: string;
  email: string;
  phone?: string;
  notes?: string;
}

export interface UpdateParticipantData {
  name?: string;
  email?: string | null;
  phone?: string | null;
  notes?: string | null;
  dateOfBirth?: Date | null;
  dateOfDeath?: Date | null;
  dateOfRegistration?: Date | null;
  nickname?: string | null;
  version?: number;
}

export class ParticipantRepository {
  constructor(private prisma: PrismaClient) {}

  async findAll(): Promise<Participant[]> {
    return this.prisma.participant.findMany({
      orderBy: { name: 'asc' },
    });
  }

  async findAllPaginated(
    page: number,
    limit: number,
    where?: Prisma.ParticipantWhereInput,
    select?: Prisma.ParticipantSelect,
    sort?: ListSort
  ): Promise<{ data: ParticipantWithPopulationNames[]; total: number }> {
    const skip = (page - 1) * limit;

    // Build query with population associations included
    const queryOptions: Prisma.ParticipantFindManyArgs = {
      where,
      skip,
      take: limit,
      orderBy: buildOrderBy(PARTICIPANT_SORT, sort),
    };

    // If select is provided, use it; otherwise include populations by default
    if (select) {
      queryOptions.select = select;
    } else {
      queryOptions.include = {
        participantPopulations: {
          include: {
            population: {
              select: { id: true, name: true },
            },
          },
        },
      };
    }

    const [data, total] = await Promise.all([
      this.prisma.participant.findMany(queryOptions),
      this.prisma.participant.count({ where }),
    ]);

    // Whether populations or only the selected fields are loaded is decided above, at runtime
    return { data: data as ParticipantWithPopulationNames[], total };
  }

  async findById(id: string): Promise<Participant | null> {
    return this.prisma.participant.findUnique({
      where: { id },
    });
  }

  async findByEmail(email: string): Promise<Participant | null> {
    return this.prisma.participant.findUnique({
      where: { email },
    });
  }

  async search(query: string): Promise<Participant[]> {
    return this.prisma.participant.findMany({
      where: {
        OR: [
          { name: { contains: query, mode: 'insensitive' } },
          { email: { contains: query, mode: 'insensitive' } },
        ],
      },
      orderBy: { name: 'asc' },
    });
  }

  async create(data: CreateParticipantData): Promise<Participant> {
    return this.prisma.participant.create({
      data,
    });
  }

  async update(id: string, data: UpdateParticipantData): Promise<Participant> {
    const { version, ...updateData } = data;

    // If version is provided, check for conflicts
    if (version !== undefined) {
      const current = await this.prisma.participant.findUnique({
        where: { id },
        select: { version: true },
      });

      if (!current) {
        throw new Error('Participant not found');
      }

      if (current.version !== version) {
        throw new Error('VERSION_CONFLICT');
      }
    }

    return this.prisma.participant.update({
      where: { id },
      data: {
        ...updateData,
        version: { increment: 1 },
      },
    });
  }

  async delete(id: string): Promise<Participant> {
    return this.prisma.participant.delete({
      where: { id },
    });
  }

  async exists(id: string): Promise<boolean> {
    const count = await this.prisma.participant.count({
      where: { id },
    });
    return count > 0;
  }
}
