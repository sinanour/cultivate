import { describe, expect, it } from 'vitest';
import {
  ALL_TIME,
  readDateRangeParams,
  resolveDateRange,
  resolveEngagementDateTimeRange,
  writeDateRangeParams,
  type DateRange,
} from '../date-range.utils';

describe('date range utils', () => {
  it.each<[string, DateRange | null, { startDate?: string; endDate?: string }]>([
    ['today without a range', null, { startDate: '2025-06-15', endDate: '2025-06-15' }],
    ['no dates for all time', ALL_TIME, {}],
    ['the days of an absolute range', { type: 'absolute', startDate: '2024-01-01', endDate: '2024-12-31' }, { startDate: '2024-01-01', endDate: '2024-12-31' }],
    ['an open-ended absolute range', { type: 'absolute', startDate: '2024-01-01' }, { startDate: '2024-01-01', endDate: undefined }],
    ['the last days up to today', { type: 'relative', amount: 30, unit: 'day' }, { startDate: '2025-05-16', endDate: '2025-06-15' }],
    ['the last weeks up to today', { type: 'relative', amount: 2, unit: 'week' }, { startDate: '2025-06-01', endDate: '2025-06-15' }],
    ['the last months up to today', { type: 'relative', amount: 6, unit: 'month' }, { startDate: '2024-12-15', endDate: '2025-06-15' }],
    ['the last years up to today', { type: 'relative', amount: 1, unit: 'year' }, { startDate: '2024-06-15', endDate: '2025-06-15' }],
  ])('resolves %s', (_name, range, expected) => {
    expect(resolveDateRange(range, '2025-06-15')).toEqual(expected);
  });

  it('leaves today to the engagement APIs, which report on it without dates', () => {
    expect(resolveEngagementDateTimeRange(null)).toEqual({});
    const { startDate, endDate } = resolveEngagementDateTimeRange({ type: 'absolute', startDate: '2024-01-01', endDate: '2024-12-31' });
    expect(startDate).toBeDefined();
    expect(endDate).toBeDefined();
  });

  it.each<[string, DateRange | null, string]>([
    ['nothing for today', null, ''],
    ['dateRange=all for all time', ALL_TIME, 'f_dateRange=all'],
    ['the relative period', { type: 'relative', amount: 90, unit: 'day' }, 'f_relativePeriod=-90d'],
    ['both days of an absolute range', { type: 'absolute', startDate: '2024-01-01', endDate: '2024-12-31' }, 'f_startDate=2024-01-01&f_endDate=2024-12-31'],
  ])('writes %s to the URL and reads it back', (_name, range, search) => {
    const params = new URLSearchParams();
    writeDateRangeParams(params, range, 'f_');
    expect(params.toString()).toBe(search);
    expect(readDateRangeParams(params, 'f_')).toEqual(range);
  });

  it('reads the units of relative periods and ignores what it does not know', () => {
    expect(readDateRangeParams(new URLSearchParams('relativePeriod=-6m'))).toEqual({ type: 'relative', amount: 6, unit: 'month' });
    expect(readDateRangeParams(new URLSearchParams('relativePeriod=-2w'))).toEqual({ type: 'relative', amount: 2, unit: 'week' });
    expect(readDateRangeParams(new URLSearchParams('relativePeriod=soon&dateRange=some'))).toBeNull();
  });
});
