import { describe, expect, it, vi } from 'vitest';
import type { SavedReport } from '../../services/api/saved-report.service';
import { isSameReport, reportToState, stateToFilter, type ReportState } from '../saved-report.utils';
import { joinParamValues, splitParamValues } from '../url-params.utils';

const token = (propertyKey: string | undefined, value: string) => ({ propertyKey, operator: '=' as const, value });
const state = (tokens: ReturnType<typeof token>[], rest: Partial<ReportState> = {}): ReportState => ({
    dateRange: null,
    filterTokens: { tokens, operation: 'and' },
    grouping: [],
    ...rest,
});
const report = (filter: Partial<SavedReport['filter']>, filterNames: Record<string, string> = {}): SavedReport => ({
    id: 'r1',
    name: 'Report',
    reportType: 'ENGAGEMENT',
    isPublic: false,
    filter: { dateRange: null, activityCategoryIds: [], activityTypeIds: [], venueIds: [], populationIds: [], groupBy: [], ...filter },
    filterNames,
    owner: { id: 'u1', name: 'Owner' },
    access: 'OWNER',
    version: 1,
    createdAt: '',
    updatedAt: '',
});

describe('saved report utils', () => {
    it('round-trips between a report and what the dashboard shows', async () => {
        const ids: Record<string, string> = { 'venue:Hall, North Wing': 'v1', 'activityType:Choir': 't1', 'activityCategory:Choir': 'c1' };
        const saved = report(
            { dateRange: { type: 'relative', amount: 90, unit: 'day' }, venueIds: ['v1'], activityTypeIds: ['t1'], activityCategoryIds: ['c1'], groupBy: ['venue'] },
            { v1: 'Hall, North Wing', t1: 'Choir', c1: 'Choir' }
        );
        const { state: shown, unavailable } = reportToState(saved);
        expect(unavailable).toBe(0);
        const { filter, unknown } = await stateToFilter(shown, async (key, name) => ids[`${key}:${name}`]);
        expect(unknown).toEqual([]);
        expect(filter).toEqual(saved.filter);
    });

    it('counts filter values that cannot be shown', () => {
        const result = reportToState(report({ venueIds: ['v1', 'gone'], groupBy: ['venue', 'activityType'] }, { v1: 'Hall' }), false);
        expect(result.unavailable).toBe(1);
        expect(result.state.filterTokens.tokens).toEqual([token('venue', 'Hall')]);
        expect(result.state.grouping).toEqual(['activityType']); // venues are hidden from this user
    });

    it('reports values that match nothing rather than dropping them', async () => {
        const resolve = vi.fn(async (_key: string, name: string) => (name === 'Hall' ? 'v1' : undefined));
        const { filter, unknown } = await stateToFilter(state([token('venue', 'Hall, Nowhere'), token(undefined, 'text')]), resolve);
        expect(filter.venueIds).toEqual(['v1']);
        expect(unknown).toEqual(['Nowhere', 'text']);
    });

    it('compares reports regardless of the order of filters, but not of grouping', () => {
        const a = token('venue', 'A');
        const b = token('venue', 'B');
        expect(isSameReport(state([a, b]), state([b, a]))).toBe(true);
        expect(isSameReport(state([a]), state([a], { grouping: null }))).toBe(true);
        expect(isSameReport(state([a]), state([b]))).toBe(false);
        expect(isSameReport(state([], { grouping: ['venue', 'activityType'] }), state([], { grouping: ['activityType', 'venue'] }))).toBe(false);
        expect(isSameReport(state([], { period: 'DAY' }), state([], { period: 'WEEK' }))).toBe(false);
        const range = { startDate: '2026-01-01', endDate: '2026-02-01' };
        expect(isSameReport(state([], { dateRange: { type: 'absolute', ...range } }), state([], { dateRange: range }))).toBe(true);
    });

    it('saves all time apart from today', async () => {
        const resolveId = vi.fn();
        expect((await stateToFilter(state([], { dateRange: { type: 'allTime' } }), resolveId)).filter.dateRange).toEqual({ type: 'allTime' });
        expect((await stateToFilter(state([]), resolveId)).filter.dateRange).toBeNull();
        expect(reportToState(report({ dateRange: { type: 'allTime' } })).state.dateRange).toEqual({ type: 'allTime' });
        expect(isSameReport(state([], { dateRange: { type: 'allTime' } }), state([]))).toBe(false);
    });

    it('keeps commas within values in URL parameters', () => {
        const values = ['Hall, North Wing', 'Back\\slash', 'Plain'];
        expect(splitParamValues(joinParamValues(values))).toEqual(values);
        expect(splitParamValues('A, B,,C')).toEqual(['A', 'B', 'C']); // links made before escaping
    });
});
