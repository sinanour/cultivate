/**
 * The date range the pages filter by, how links spell it, and the days it covers.
 *
 * Without a range (null) a page shows the community as it is today: the activities going on now, the people taking
 * part in them, and so on. To see the past as well, the user chooses a range, or "All time" to not limit by date.
 */
import { todayIsoDate } from './assignment-period.utils';

export type DateRangeUnit = 'day' | 'week' | 'month' | 'year';

export interface DateRange {
  /** Absolute ranges are fixed days, relative ones end today, and all time is not limited by date. */
  type?: 'absolute' | 'relative' | 'allTime';
  /** YYYY-MM-DD, for absolute ranges. */
  startDate?: string;
  endDate?: string;
  /** For relative ranges: the last `amount` units up to today. */
  amount?: number;
  unit?: DateRangeUnit;
}

export const ALL_TIME: DateRange = { type: 'allTime' };

/** The value of the `dateRange` URL parameter for all time. */
const ALL_TIME_PARAM = 'all';

const UNIT_LETTERS: Record<DateRangeUnit, string> = { day: 'd', week: 'w', month: 'm', year: 'y' };

/**
 * The date range in URL parameters, after an optional prefix: `dateRange=all`, `relativePeriod=-90d`, or `startDate`
 * and `endDate`. An absolute range may have only one of its dates.
 */
export function readDateRangeParams(params: URLSearchParams, prefix = ''): DateRange | null {
  if (params.get(`${prefix}dateRange`) === ALL_TIME_PARAM) return ALL_TIME;

  const match = params.get(`${prefix}relativePeriod`)?.match(/^-(\d+)([dwmy])$/);
  if (match) {
    const unit = (Object.keys(UNIT_LETTERS) as DateRangeUnit[]).find((u) => UNIT_LETTERS[u] === match[2])!;
    return { type: 'relative', amount: parseInt(match[1], 10), unit };
  }

  const startDate = params.get(`${prefix}startDate`) || undefined;
  const endDate = params.get(`${prefix}endDate`) || undefined;
  return startDate || endDate ? { type: 'absolute', startDate, endDate } : null;
}

/** Set the URL parameters of a date range, as readDateRangeParams reads them. Today, the default, sets none. */
export function writeDateRangeParams(params: URLSearchParams, range: DateRange | null, prefix = ''): void {
  if (range?.type === 'allTime') {
    params.set(`${prefix}dateRange`, ALL_TIME_PARAM);
  } else if (range?.type === 'relative' && range.amount && range.unit) {
    params.set(`${prefix}relativePeriod`, `-${range.amount}${UNIT_LETTERS[range.unit]}`);
  } else if (range?.type === 'absolute' && range.startDate && range.endDate) {
    params.set(`${prefix}startDate`, range.startDate);
    params.set(`${prefix}endDate`, range.endDate);
  }
}

/** The day `amount` units before a YYYY-MM-DD day. */
function daysBefore(day: string, amount: number, unit: DateRangeUnit): string {
  const date = new Date(`${day}T00:00:00Z`);
  switch (unit) {
    case 'day':
      date.setUTCDate(date.getUTCDate() - amount);
      break;
    case 'week':
      date.setUTCDate(date.getUTCDate() - amount * 7);
      break;
    case 'month':
      date.setUTCMonth(date.getUTCMonth() - amount);
      break;
    case 'year':
      date.setUTCFullYear(date.getUTCFullYear() - amount);
      break;
  }
  return date.toISOString().split('T')[0];
}

/**
 * The first and last days (YYYY-MM-DD) of a date range: today for no range, and neither for all time.
 * `today` is for tests.
 */
export function resolveDateRange(
  range: DateRange | null | undefined,
  today: string = todayIsoDate(),
): { startDate?: string; endDate?: string } {
  if (range?.type === 'allTime') return {};
  if (range?.type === 'absolute' && (range.startDate || range.endDate)) {
    return { startDate: range.startDate, endDate: range.endDate };
  }
  if (range?.type === 'relative' && range.amount && range.unit) {
    return { startDate: daysBefore(today, range.amount, range.unit), endDate: today };
  }
  return { startDate: today, endDate: today };
}

/** A YYYY-MM-DD day as an ISO date-time at the start or the end of that day, for APIs that take date-times. */
export function toISODateTime(dateString: string, isEndOfDay = false): string {
  const date = new Date(dateString);
  if (isEndOfDay) {
    date.setHours(23, 59, 59, 999);
  } else {
    date.setHours(0, 0, 0, 0);
  }
  return date.toISOString();
}

/** resolveDateRange, as date-times from the start of the first day to the end of the last. */
export function resolveDateTimeRange(range: DateRange | null | undefined): { startDate?: string; endDate?: string } {
  const { startDate, endDate } = resolveDateRange(range);
  return {
    startDate: startDate && toISODateTime(startDate, false),
    endDate: endDate && toISODateTime(endDate, true),
  };
}

/**
 * resolveDateTimeRange for the engagement APIs, which report on today when they are given no dates. Today, the
 * default, is left to them, so that it stays a snapshot of today rather than a range of one day. They cannot report
 * on all time, so the engagement pages do not offer it.
 */
export function resolveEngagementDateTimeRange(range: DateRange | null | undefined): { startDate?: string; endDate?: string } {
  return range ? resolveDateTimeRange(range) : {};
}
