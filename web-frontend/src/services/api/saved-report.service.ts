import { ApiClient } from './api.client';
import type { TimePeriod } from '../../utils/constants';

export type SavedReportType = 'ENGAGEMENT' | 'GROWTH';
export type SharedAccess = 'VIEW' | 'EDIT';

export type ReportDateRange =
    | { type: 'absolute'; startDate: string; endDate: string }
    | { type: 'relative'; amount: number; unit: 'day' | 'week' | 'month' | 'year' }
    | { type: 'allTime' };

export interface SavedReportFilter {
    /** Null for today, the current snapshot. */
    dateRange: ReportDateRange | null;
    activityCategoryIds: string[];
    activityTypeIds: string[];
    venueIds: string[];
    populationIds: string[];
    /** Dimensions for engagement reports, one view for growth reports. */
    groupBy: string[] | string;
    /** Growth reports only. */
    period?: TimePeriod;
}

export interface ReportShare {
    userId: string;
    access: SharedAccess;
}

export interface SavedReport {
    id: string;
    name: string;
    reportType: SavedReportType;
    isPublic: boolean;
    filter: SavedReportFilter;
    /** Names of the records in the filter, by ID. Records that are gone or that the user may not see are missing. */
    filterNames: Record<string, string>;
    owner: { id: string; name: string | null };
    access: 'OWNER' | SharedAccess;
    /** Only present for the owner. */
    shares?: Array<ReportShare & { name: string }>;
    version: number;
    createdAt: string;
    updatedAt: string;
}

export interface ShareableUser {
    id: string;
    name: string;
    email: string;
    /** Whether the user's role lets them edit at all. */
    canEdit: boolean;
}

interface SavedReportDetails {
    name: string;
    isPublic?: boolean;
    shares?: ReportShare[];
}

export class SavedReportService {
    /** The user's own reports, those shared with them and public ones. */
    static async getSavedReports(reportType: SavedReportType): Promise<SavedReport[]> {
        return ApiClient.get<SavedReport[]>(`/saved-reports?reportType=${reportType}`);
    }

    static async getSavedReport(id: string): Promise<SavedReport> {
        return ApiClient.get<SavedReport>(`/saved-reports/${encodeURIComponent(id)}`);
    }

    static async createSavedReport(
        data: SavedReportDetails & { reportType: SavedReportType; filter: SavedReportFilter }
    ): Promise<SavedReport> {
        return ApiClient.post<SavedReport>('/saved-reports', data);
    }

    static async updateSavedReport(
        id: string,
        data: Partial<SavedReportDetails> & { filter?: SavedReportFilter; version: number }
    ): Promise<SavedReport> {
        return ApiClient.put<SavedReport>(`/saved-reports/${id}`, data);
    }

    static async deleteSavedReport(id: string): Promise<void> {
        await ApiClient.delete(`/saved-reports/${id}`);
    }

    static async getShareableUsers(): Promise<ShareableUser[]> {
        return ApiClient.get<ShareableUser[]>('/saved-reports/shareable-users');
    }
}
