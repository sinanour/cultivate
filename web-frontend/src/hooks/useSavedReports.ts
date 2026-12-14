import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
    SavedReportService,
    type ReportShare,
    type SavedReport,
    type SavedReportType,
} from '../services/api/saved-report.service';
import { FILTER_FIELDS, isSameReport, reportToState, stateToFilter, type ReportState } from '../utils/saved-report.utils';
import { isVersionConflict } from '../utils/version-conflict.utils';
import { useAuth } from './useAuth';
import { useNotification } from './useNotification';
import { usePermissions } from './usePermissions';

/** URL parameters. A link to a report opens it as it is now, unless it was made with unsaved changes to the filters. */
const REPORT_PARAM = 'report';
const MODIFIED_PARAM = 'reportModified';
const PERIOD_PARAM = 'period';

export interface ReportDetails {
    name: string;
    isPublic?: boolean;
    shares?: ReportShare[];
}

interface UseSavedReportsOptions {
    reportType: SavedReportType;
    /** What the dashboard shows, whether or not the report has been run with it. */
    current: ReportState | null;
    resolveId: (propertyKey: string, name: string) => Promise<string | undefined>;
    rememberId: (propertyKey: string, name: string, id: string) => void;
    /** Show the given state and run the report. */
    run: (state: ReportState) => void;
    /** Write the filters to the URL, by default those last run. */
    syncUrl: (state?: ReportState) => void;
}

const isNotFound = (error: unknown) => (error as { response?: { status?: number } })?.response?.status === 404;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong');

/** The saved filters of one of the analytics dashboards, and the one that is open. */
export function useSavedReports({ reportType, current, resolveId, rememberId, run, syncUrl }: UseSavedReportsOptions) {
    const { user } = useAuth();
    const { canCreate } = usePermissions();
    const { showNotification } = useNotification();
    const queryClient = useQueryClient();
    const [searchParams] = useSearchParams();
    const allowVenues = user?.role !== 'PII_RESTRICTED';

    const { data: reports = [], isLoading: isLoadingReports, isError } = useQuery({
        queryKey: ['saved-reports', reportType],
        queryFn: () => SavedReportService.getSavedReports(reportType),
        staleTime: 0, // others may have shared or changed reports
    });
    const refreshList = useCallback(
        () => void queryClient.invalidateQueries({ queryKey: ['saved-reports', reportType] }),
        [queryClient, reportType]
    );

    // The open report as it was when opened or last saved. The ref serves the URL, which is written before rendering.
    const [selected, setSelected] = useState<SavedReport | null>(null);
    const selectedRef = useRef<SavedReport | null>(null);
    const [isOpening, setIsOpening] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const lastRequest = useRef(0);

    const select = useCallback(
        (report: SavedReport | null) => {
            for (const [propertyKey, field] of FILTER_FIELDS) {
                for (const id of report?.filter[field] ?? []) {
                    const name = report!.filterNames[id];
                    if (name !== undefined) rememberId(propertyKey, name, id);
                }
            }
            selectedRef.current = report;
            setSelected(report);
        },
        [rememberId]
    );

    /** Open a report and run it, or only open it when the URL already has changed filters for it. */
    const open = useCallback(
        async (id: string, { keepFilters = false } = {}) => {
            const request = ++lastRequest.current;
            setIsOpening(true);
            try {
                const report = await SavedReportService.getSavedReport(id);
                if (request !== lastRequest.current) return;
                if (report.reportType !== reportType) throw Object.assign(new Error(), { response: { status: 404 } });
                select(report);
                if (!keepFilters) run(reportToState(report, allowVenues).state);
            } catch (error) {
                if (request !== lastRequest.current) return;
                if (isNotFound(error)) {
                    showNotification('warning', 'It has been removed or is no longer shared with you.', 'Saved report not available');
                    refreshList();
                    if (!selectedRef.current) syncUrl();
                } else {
                    showNotification('error', messageOf(error), 'Could not open the saved report');
                }
            } finally {
                if (request === lastRequest.current) setIsOpening(false);
            }
        },
        [allowVenues, refreshList, reportType, run, select, showNotification, syncUrl]
    );

    // Follow a link to a report
    const initialParams = useRef(searchParams);
    const openRef = useRef(open);
    useEffect(() => {
        const id = initialParams.current.get(REPORT_PARAM);
        if (id) void openRef.current(id, { keepFilters: initialParams.current.has(MODIFIED_PARAM) });
        const requests = lastRequest;
        return () => void requests.current++; // ignore the response once the page is closed
    }, []);

    /** Stop using the open report, leaving the filters as they are. */
    const close = useCallback(() => {
        lastRequest.current++;
        setIsOpening(false);
        select(null);
    }, [select]);

    /** Describe a state in the URL: an unchanged report by its ID only, so that the link keeps up with the report. */
    const extendUrl = useCallback(
        (params: URLSearchParams, state: ReportState) => {
            const report = selectedRef.current;
            params.delete(REPORT_PARAM);
            params.delete(MODIFIED_PARAM);
            if (state.period) params.set(PERIOD_PARAM, state.period);
            if (!report) return;
            params.set(REPORT_PARAM, report.id);
            if (isSameReport(reportToState(report, allowVenues).state, state)) {
                params.delete(PERIOD_PARAM);
                [...params.keys()].filter((key) => key.startsWith('filter_')).forEach((key) => params.delete(key));
            } else {
                params.set(MODIFIED_PARAM, 'true');
            }
        },
        [allowVenues]
    );

    const saved = selected && reportToState(selected, allowVenues);
    const isModified = !!saved && !!current && !isSameReport(saved.state, current);

    const currentFilter = async () => {
        if (!current) throw new Error('The filters are still loading');
        const { filter, unknown } = await stateToFilter(current, resolveId);
        if (unknown.length > 0) {
            const values = unknown.map((name) => `“${name}”`).join(', ');
            throw new Error(`Nothing matches ${values}. Choose a value from the list or remove the filter, then save again.`);
        }
        return filter;
    };

    const change = async <T,>(work: () => Promise<T>): Promise<T> => {
        setIsSaving(true);
        try {
            return await work();
        } catch (error) {
            if (isVersionConflict(error)) {
                throw new Error('Someone else has changed this report since you opened it. Choose it again to see the new version, or save yours as a new report.');
            }
            throw error;
        } finally {
            setIsSaving(false);
            refreshList();
        }
    };

    /** Save the current filters as a new report and open it. Throws when that fails, for the form to show. */
    const saveAsNew = (details: ReportDetails) =>
        change(async () => {
            const report = await SavedReportService.createSavedReport({ ...details, reportType, filter: await currentFilter() });
            select(report);
            syncUrl(current!);
            showNotification('success', `Saved “${report.name}”`);
        });

    /** Change the name of the open report and who can use it. Throws when that fails, for the form to show. */
    const updateDetails = (details: ReportDetails) =>
        change(async () => {
            const { id, version } = selected!;
            const report = await SavedReportService.updateSavedReport(id, { ...details, version });
            select(report);
            showNotification('success', `Saved “${report.name}”`);
        });

    /** Save the current filters to the open report. */
    const save = async () => {
        try {
            await change(async () => {
                const { id, version } = selected!;
                const report = await SavedReportService.updateSavedReport(id, { filter: await currentFilter(), version });
                select(report);
                syncUrl(current!);
                showNotification('success', `Saved “${report.name}”`);
            });
        } catch (error) {
            showNotification('error', messageOf(error), 'Could not save the report');
        }
    };

    const remove = async () => {
        const { id, name } = selected!;
        try {
            await change(() => SavedReportService.deleteSavedReport(id));
            close();
            syncUrl();
            showNotification('success', `Removed “${name}”`);
        } catch (error) {
            showNotification('error', messageOf(error), 'Could not remove the report');
        }
    };

    const canEditSelected = canCreate() && !!selected && selected.access !== 'VIEW';
    return {
        reports,
        isLoadingReports,
        isError,
        selected,
        isOpening,
        isSaving,
        isModified,
        /** How many filter values of the open report are ignored, as they are gone or hidden from the user. */
        unavailable: saved?.unavailable ?? 0,
        canCreate: canCreate(),
        canEdit: canEditSelected,
        /** Share and remove. */
        canManage: canEditSelected && selected?.access === 'OWNER',
        open: (id: string) => void open(id),
        /** Stop using the open report, leaving the filters as they are. */
        deselect: () => {
            close();
            syncUrl();
        },
        /** For when the URL is about to be written anyway. */
        close,
        discardChanges: () => saved && run(saved.state),
        save,
        saveAsNew,
        updateDetails,
        remove,
        extendUrl,
    };
}

export type SavedReports = ReturnType<typeof useSavedReports>;
