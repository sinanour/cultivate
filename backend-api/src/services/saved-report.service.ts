import { Prisma, SavedReportAccess, SavedReportType, UserRole } from '@prisma/client';
import { SavedReportRecord, SavedReportRepository, ShareInput } from '../repositories/saved-report.repository';
import { AppError, AuthorizationError, NotFoundError, ValidationError } from '../types/errors.types';
import { AuthorizationContext } from '../utils/auth.utils';
import {
  REPORT_FILTER_SCHEMAS,
  SavedReportCreateInput,
  SavedReportFilter,
  SavedReportUpdateInput,
} from '../utils/saved-report.schemas';

/** What a user may do with a report. Only its owner may share or remove it. */
type EffectiveAccess = 'OWNER' | SavedReportAccess;

export interface SavedReportView {
  id: string;
  name: string;
  reportType: SavedReportType;
  isPublic: boolean;
  filter: SavedReportFilter;
  /** Names of the records the filter refers to, by ID. Records that are gone or hidden from the user are missing. */
  filterNames: Record<string, string>;
  owner: { id: string; name: string | null };
  access: EffectiveAccess;
  /** Who the report is shared with. Only its owner can see this. */
  shares?: Array<{ userId: string; name: string; access: SavedReportAccess }>;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const canWrite = (role: string) => role === UserRole.ADMINISTRATOR || role === UserRole.EDITOR;
const userName = (user: { displayName: string | null; email: string }) => user.displayName || user.email;

export class SavedReportService {
  constructor(private repository: SavedReportRepository) {}

  async list(user: AuthorizationContext, reportType?: SavedReportType): Promise<SavedReportView[]> {
    return this.present(await this.repository.findAccessible(user.userId, reportType), user);
  }

  async get(user: AuthorizationContext, id: string): Promise<SavedReportView> {
    const { report } = await this.find(user, id);
    return (await this.present([report], user))[0];
  }

  async create(user: AuthorizationContext, input: SavedReportCreateInput): Promise<SavedReportView> {
    const filter = parseFilter(input.reportType, input.filter);
    await this.checkShares(user.userId, input.shares);
    const { name, reportType, isPublic } = input;
    const report = await this.repository
      .create({ name, reportType, isPublic, ownerId: user.userId, filter }, input.shares)
      .catch(translateError);
    return (await this.present([report], user))[0];
  }

  async update(user: AuthorizationContext, id: string, input: SavedReportUpdateInput): Promise<SavedReportView> {
    const { report, access } = await this.find(user, id);
    if (access === 'VIEW') throw new AuthorizationError('You can view this saved report but not change it');
    if (access !== 'OWNER' && (input.isPublic !== undefined || input.shares !== undefined)) {
      throw new AuthorizationError('Only its owner can choose who has access to a saved report');
    }
    const filter = input.filter && parseFilter(report.reportType, input.filter);
    if (input.shares) await this.checkShares(report.ownerId, input.shares);

    const { name, isPublic, shares, version = report.version } = input;
    const updated = await this.repository.update(id, version, { name, isPublic, filter }, shares).catch(translateError);
    if (!updated) {
      throw new AppError('VERSION_CONFLICT', 'This saved report has been changed or removed by someone else since you opened it.', 409);
    }
    return this.get(user, id);
  }

  async delete(user: AuthorizationContext, id: string): Promise<void> {
    const { access } = await this.find(user, id);
    if (access !== 'OWNER') throw new AuthorizationError('Only its owner can remove a saved report');
    await this.repository.delete(id).catch(translateError);
  }

  /** Everyone a user could share a report with. */
  async shareableUsers(userId: string) {
    const users = await this.repository.findUsers({ id: { not: userId } });
    return users
      .map((user) => ({ id: user.id, name: userName(user), email: user.email, canEdit: canWrite(user.role) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Find a report the user may at least view. Others are reported as not found, so as not to confirm they exist. */
  private async find(user: AuthorizationContext, id: string): Promise<{ report: SavedReportRecord; access: EffectiveAccess }> {
    const report = await this.repository.findById(id);
    const access = report && accessOf(report, user);
    if (!report || !access) throw new NotFoundError('Saved report not found');
    return { report, access };
  }

  private async checkShares(ownerId: string, shares: ShareInput[]): Promise<void> {
    if (shares.length === 0) return;
    if (shares.some((share) => share.userId === ownerId)) {
      throw new ValidationError('The owner always has full access, so the report cannot be shared with them');
    }
    const users = await this.repository.findUsers({ id: { in: shares.map((share) => share.userId) } });
    if (users.length !== shares.length) {
      throw new AppError('INVALID_REFERENCE', 'One of the people to share with no longer has an account', 400);
    }
  }

  private async present(reports: SavedReportRecord[], user: AuthorizationContext): Promise<SavedReportView[]> {
    const filters = reports.map((report) => report.filter as unknown as SavedReportFilter);
    const collect = (key: 'activityCategoryIds' | 'activityTypeIds' | 'venueIds' | 'populationIds') => [
      ...new Set(filters.flatMap((filter) => filter[key])),
    ];
    const records = await this.repository.findFilterRecords(
      {
        activityCategoryIds: collect('activityCategoryIds'),
        activityTypeIds: collect('activityTypeIds'),
        // Venue names are personal data
        venueIds: user.userRole === UserRole.PII_RESTRICTED ? [] : collect('venueIds'),
        populationIds: collect('populationIds'),
      },
      user.hasGeographicRestrictions ? { geographicAreaId: { in: user.authorizedAreaIds } } : {}
    );
    const names = new Map(records.map((record) => [record.id, record.name]));

    return reports.map((report, index) => {
      const filter = filters[index];
      const referenced = [...filter.activityCategoryIds, ...filter.activityTypeIds, ...filter.venueIds, ...filter.populationIds];
      const access = accessOf(report, user)!;
      return {
        id: report.id,
        name: report.name,
        reportType: report.reportType,
        isPublic: report.isPublic,
        filter,
        filterNames: Object.fromEntries(referenced.flatMap((id) => (names.has(id) ? [[id, names.get(id)!]] : []))),
        // Email addresses are only shown to those who can look them up anyway, to share their own reports
        owner: { id: report.owner.id, name: report.owner.displayName || (canWrite(user.userRole) ? report.owner.email : null) },
        access,
        ...(access === 'OWNER' && {
          shares: report.shares.map((share) => ({ userId: share.userId, name: userName(share.user), access: share.access })),
        }),
        version: report.version,
        createdAt: report.createdAt,
        updatedAt: report.updatedAt,
      };
    });
  }
}

/** Read-only roles can never edit, even if a report was shared with them for editing. */
function accessOf(report: SavedReportRecord, user: AuthorizationContext): EffectiveAccess | null {
  if (report.ownerId === user.userId) return 'OWNER';
  const share = report.shares.find((s) => s.userId === user.userId);
  if (share?.access === 'EDIT' && canWrite(user.userRole)) return 'EDIT';
  return share || report.isPublic ? 'VIEW' : null;
}

function parseFilter(reportType: SavedReportType, filter: unknown): SavedReportFilter {
  const result = REPORT_FILTER_SCHEMAS[reportType].safeParse(filter);
  if (!result.success) {
    throw new ValidationError('Invalid report filter', {
      issues: result.error.issues.map((issue) => ({ path: ['filter', ...issue.path].join('.'), message: issue.message })),
    });
  }
  return result.data;
}

function translateError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      throw new AppError('DUPLICATE_NAME', 'There is already a saved report with this name. Choose another name.', 400);
    }
    if (error.code === 'P2025') throw new NotFoundError('Saved report not found');
    if (error.code === 'P2003') throw new AppError('INVALID_REFERENCE', 'One of the people to share with no longer has an account', 400);
  }
  throw error;
}
