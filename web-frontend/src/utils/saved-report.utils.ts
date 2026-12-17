import type { PropertyFilterProps } from '@cloudscape-design/components/property-filter';
import type { FilterGroupingState } from '../components/common/FilterGroupingPanel';
import type { ReportDateRange, SavedReport, SavedReportFilter } from '../services/api/saved-report.service';
import type { TimePeriod } from './constants';

/** Everything a saved report remembers, as the dashboards show it. */
export interface ReportState extends FilterGroupingState {
    /** Growth reports only. */
    period?: TimePeriod;
}

export const FILTER_FIELDS = [
    ['activityCategory', 'activityCategoryIds'],
    ['activityType', 'activityTypeIds'],
    ['venue', 'venueIds'],
    ['population', 'populationIds'],
] as const;

/**
 * The names in a filter token. Links to a report join several names with commas, but a name can contain one too,
 * so a value that is known as a whole is not split.
 */
export function namesInToken(token: PropertyFilterProps.Token, isKnown: (name: string) => boolean): string[] {
    const value = String(token.value ?? '').trim();
    if (!value) return [];
    if (isKnown(value)) return [value];
    return value.split(',').map((name) => name.trim()).filter(Boolean);
}

/** What the dashboard shows for a saved report. `unavailable` counts filter values that are gone or hidden from the user. */
export function reportToState(report: SavedReport, allowVenues = true): { state: ReportState; unavailable: number } {
    const { filter, filterNames } = report;
    const tokens: PropertyFilterProps.Token[] = [];
    let unavailable = 0;
    for (const [propertyKey, field] of FILTER_FIELDS) {
        for (const id of filter[field]) {
            if (filterNames[id] === undefined) unavailable++;
            else tokens.push({ propertyKey, operator: '=', value: filterNames[id] });
        }
    }
    const grouping = Array.isArray(filter.groupBy) && !allowVenues ? filter.groupBy.filter((d) => d !== 'venue') : filter.groupBy;
    return {
        state: {
            dateRange: filter.dateRange,
            filterTokens: { tokens, operation: 'and' },
            grouping,
            ...(filter.period && { period: filter.period }),
        },
        unavailable,
    };
}

function toReportDateRange(range: FilterGroupingState['dateRange']): ReportDateRange | null {
    if (range?.type === 'allTime') {
        return { type: 'allTime' };
    }
    if (range?.type === 'relative' && range.amount && range.unit) {
        return { type: 'relative', amount: range.amount, unit: range.unit };
    }
    if (range?.startDate && range.endDate) {
        return { type: 'absolute', startDate: range.startDate, endDate: range.endDate };
    }
    return null;
}

/** Whether two states are the same report, whatever the order of their filters. */
export function isSameReport(a: ReportState, b: ReportState): boolean {
    const key = ({ dateRange, filterTokens, grouping, period }: ReportState) =>
        JSON.stringify([
            toReportDateRange(dateRange),
            [...new Set(filterTokens.tokens.map((t) => JSON.stringify([t.propertyKey, t.operator, t.value])))].sort(),
            grouping ?? [],
            period,
        ]);
    return key(a) === key(b);
}

/**
 * The filter to save for what the dashboard shows. `unknown` lists typed values that match no record: the report
 * ignores them when it runs, so they cannot be saved.
 */
export async function stateToFilter(
    state: ReportState,
    resolveId: (propertyKey: string, name: string) => Promise<string | undefined>
): Promise<{ filter: SavedReportFilter; unknown: string[] }> {
    const unknown: string[] = [];
    const filter: SavedReportFilter = {
        dateRange: toReportDateRange(state.dateRange),
        activityCategoryIds: [],
        activityTypeIds: [],
        venueIds: [],
        populationIds: [],
        groupBy: state.grouping ?? [],
        ...(state.period && { period: state.period }),
    };
    for (const token of state.filterTokens.tokens) {
        const field = FILTER_FIELDS.find(([key]) => key === token.propertyKey)?.[1];
        const whole = String(token.value ?? '').trim();
        const wholeId = field && (await resolveId(token.propertyKey!, whole));
        for (const name of wholeId ? [whole] : namesInToken(token, () => !field)) {
            const id = wholeId ?? (field && (await resolveId(token.propertyKey!, name)));
            if (!field || !id) unknown.push(name);
            else if (!filter[field].includes(id)) filter[field].push(id);
        }
    }
    return { filter, unknown };
}
