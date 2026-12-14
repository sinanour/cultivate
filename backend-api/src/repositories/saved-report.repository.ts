import { Prisma, PrismaClient, SavedReportAccess, SavedReportType } from '@prisma/client';

const INCLUDE = {
  owner: { select: { id: true, displayName: true, email: true } },
  shares: {
    select: { userId: true, access: true, user: { select: { displayName: true, email: true, role: true } } },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.SavedReportInclude;

export type SavedReportRecord = Prisma.SavedReportGetPayload<{ include: typeof INCLUDE }>;
export type ShareInput = { userId: string; access: SavedReportAccess };
type NamedRecord = { id: string; name: string };

export class SavedReportRepository {
  constructor(private prisma: PrismaClient) {}

  /** The reports a user may at least view: their own, those shared with them, and public ones. */
  async findAccessible(userId: string, reportType?: SavedReportType): Promise<SavedReportRecord[]> {
    return this.prisma.savedReport.findMany({
      where: { reportType, OR: [{ ownerId: userId }, { isPublic: true }, { shares: { some: { userId } } }] },
      include: INCLUDE,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  async findById(id: string): Promise<SavedReportRecord | null> {
    return this.prisma.savedReport.findUnique({ where: { id }, include: INCLUDE });
  }

  async create(
    data: { name: string; reportType: SavedReportType; ownerId: string; isPublic: boolean; filter: Prisma.InputJsonValue },
    shares: ShareInput[]
  ): Promise<SavedReportRecord> {
    return this.prisma.savedReport.create({ data: { ...data, shares: { create: shares } }, include: INCLUDE });
  }

  /** Returns false, changing nothing, unless the report still has the given version. */
  async update(
    id: string,
    version: number,
    data: { name?: string; isPublic?: boolean; filter?: Prisma.InputJsonValue },
    shares?: ShareInput[]
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.savedReport.updateMany({
        where: { id, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) return false;
      if (shares) {
        // Rows that stay the same are left alone, so undo only has to restore what changed
        await tx.savedReportShare.deleteMany({ where: { reportId: id, userId: { notIn: shares.map((s) => s.userId) } } });
        for (const { userId, access } of shares) {
          await tx.savedReportShare.upsert({
            where: { reportId_userId: { reportId: id, userId } },
            create: { reportId: id, userId, access },
            update: { access },
          });
        }
      }
      return true;
    });
  }

  async delete(id: string): Promise<void> {
    await this.prisma.savedReport.delete({ where: { id } });
  }

  async findUsers(where: Prisma.UserWhereInput) {
    return this.prisma.user.findMany({
      where,
      select: { id: true, displayName: true, email: true, role: true },
      orderBy: { email: 'asc' },
    });
  }

  /** The records that filters refer to. `venues` narrows down which venues may be named. */
  async findFilterRecords(
    ids: { activityCategoryIds: string[]; activityTypeIds: string[]; venueIds: string[]; populationIds: string[] },
    venues: Prisma.VenueWhereInput
  ): Promise<NamedRecord[]> {
    const select = { id: true, name: true };
    const found = await Promise.all([
      this.prisma.activityCategory.findMany({ where: { id: { in: ids.activityCategoryIds } }, select }),
      this.prisma.activityType.findMany({ where: { id: { in: ids.activityTypeIds } }, select }),
      this.prisma.venue.findMany({ where: { AND: [{ id: { in: ids.venueIds } }, venues] }, select }),
      this.prisma.population.findMany({ where: { id: { in: ids.populationIds } }, select }),
    ]);
    return found.flat();
  }
}
