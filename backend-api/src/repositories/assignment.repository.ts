import { PrismaClient, Assignment } from '@prisma/client';

export interface CreateAssignmentData {
  activityId: string;
  participantId: string;
  roleId: string;
  notes?: string;
  effectiveFrom?: Date | null;
  effectiveTo?: Date | null;
}

export interface UpdateAssignmentData {
  participantId?: string;
  roleId?: string;
  notes?: string | null;
  effectiveFrom?: Date | null;
  effectiveTo?: Date | null;
}

const ASSIGNMENT_DETAIL_INCLUDE = {
  participant: true,
  role: true,
  activity: {
    include: {
      activityType: true,
    },
  },
} as const;

export class AssignmentRepository {
  constructor(private prisma: PrismaClient) {}

  async findByActivityId(activityId: string) {
    return this.prisma.assignment.findMany({
      where: { activityId },
      include: {
        participant: {
          include: {
            participantPopulations: {
              include: {
                population: {
                  select: { id: true, name: true }
                }
              }
            }
          }
        },
        role: true,
      },
      orderBy: [
        { participantId: 'asc' },
        { effectiveFrom: { sort: 'asc', nulls: 'first' } },
        { createdAt: 'asc' },
      ],
    });
  }

  async findById(id: string) {
    return this.prisma.assignment.findUnique({ where: { id } });
  }

  /**
   * All periods for a given participant + role on an activity (used for overlap validation).
   */
  async findPeriods(activityId: string, participantId: string, roleId: string): Promise<Assignment[]> {
    return this.prisma.assignment.findMany({
      where: { activityId, participantId, roleId },
    });
  }

  async findByParticipantId(participantId: string) {
    return this.prisma.assignment.findMany({
      where: { participantId },
      include: {
        activity: {
          include: {
            activityType: true,
          },
        },
        role: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(data: CreateAssignmentData): Promise<Assignment> {
    return this.prisma.assignment.create({
      data,
      include: ASSIGNMENT_DETAIL_INCLUDE,
    });
  }

  async updateById(id: string, data: UpdateAssignmentData): Promise<Assignment> {
    return this.prisma.assignment.update({
      where: { id },
      data,
      include: ASSIGNMENT_DETAIL_INCLUDE,
    });
  }

  async deleteById(id: string): Promise<void> {
    await this.prisma.assignment.delete({ where: { id } });
  }

  async update(activityId: string, participantId: string, data: UpdateAssignmentData): Promise<Assignment> {
    // Find the assignment to update (there might be multiple with different roles)
    // We'll update the first one found, or if roleId is provided, find by that role
    const existing = await this.prisma.assignment.findFirst({
      where: {
        activityId,
        participantId,
      },
    });

    if (!existing) {
      throw new Error('Assignment not found');
    }

    return this.prisma.assignment.update({
      where: { id: existing.id },
      data,
      include: ASSIGNMENT_DETAIL_INCLUDE,
    });
  }

  async delete(activityId: string, participantId: string): Promise<void> {
    await this.prisma.assignment.deleteMany({
      where: {
        activityId,
        participantId,
      },
    });
  }

  async deleteSpecific(activityId: string, participantId: string, roleId: string): Promise<void> {
    await this.prisma.assignment.deleteMany({
      where: {
        activityId,
        participantId,
        roleId,
      },
    });
  }
}
