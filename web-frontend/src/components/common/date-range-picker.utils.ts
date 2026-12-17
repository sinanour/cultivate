/** The values of the date range picker (Cloudscape's DateRangePicker) for the date ranges the pages filter by. */
import type { DateRangePickerProps } from '@cloudscape-design/components';
import { ALL_TIME, type DateRange, type DateRangeUnit } from '../../utils/date-range.utils';

export const ALL_TIME_KEY = 'all-time';

export const PRESETS: DateRangePickerProps.RelativeOption[] = [
  { key: 'previous-30-days', amount: 30, unit: 'day', type: 'relative' },
  { key: 'previous-90-days', amount: 90, unit: 'day', type: 'relative' },
  { key: 'previous-6-months', amount: 6, unit: 'month', type: 'relative' },
  { key: 'previous-1-year', amount: 1, unit: 'year', type: 'relative' },
];

// The picker's relative options need an amount and a unit; for all time only the key counts
export const ALL_TIME_OPTION: DateRangePickerProps.RelativeOption = { key: ALL_TIME_KEY, amount: 1, unit: 'year', type: 'relative' };

/** The picker's value for a date range. Presets keep their key, so the picker selects them rather than "Custom range". */
export function toPickerValue(range: DateRange | null | undefined): DateRangePickerProps.Value | null {
  if (range?.type === 'allTime') return ALL_TIME_OPTION;
  if (range?.type === 'relative' && range.amount && range.unit) {
    const preset = PRESETS.find((option) => option.amount === range.amount && option.unit === range.unit);
    return { type: 'relative', key: preset?.key, amount: range.amount, unit: range.unit };
  }
  if (range?.startDate && range.endDate) {
    return { type: 'absolute', startDate: range.startDate, endDate: range.endDate };
  }
  return null;
}

/** The date range of a value of the picker. */
export function fromPickerValue(value: DateRangePickerProps.Value | null): DateRange | null {
  if (value?.type === 'relative' && value.key === ALL_TIME_KEY) return ALL_TIME;
  if (value?.type === 'relative' && value.amount && value.unit) {
    return { type: 'relative', amount: value.amount, unit: value.unit as DateRangeUnit };
  }
  if (value?.type === 'absolute') {
    return { type: 'absolute', startDate: value.startDate, endDate: value.endDate };
  }
  return null;
}
