import { DateRangePicker } from '@cloudscape-design/components';
import type { DateRange } from '../../utils/date-range.utils';
import { ALL_TIME_KEY, ALL_TIME_OPTION, PRESETS, fromPickerValue, toPickerValue } from './date-range-picker.utils';

/** What the picker shows without a range: the pages show the community as it is today. */
export const DATE_RANGE_PLACEHOLDER = 'Today (current snapshot)';

const formatUnit = (unit: string, amount: number) => (amount === 1 ? unit : `${unit}s`);

export interface DateRangeFilterProps {
  value: DateRange | null;
  onChange: (range: DateRange | null) => void;
  disabled?: boolean;
  /** Offer "All time", for pages that can show everything regardless of date. */
  allowAllTime?: boolean;
}

/**
 * The date range filter of the pages. Without a range it shows today; clearing it goes back to today, and "All time",
 * among the relative ranges, shows everything regardless of date.
 */
export function DateRangeFilter({ value, onChange, disabled, allowAllTime = true }: DateRangeFilterProps) {
  return (
    <DateRangePicker
      value={toPickerValue(value)}
      onChange={({ detail }) => onChange(fromPickerValue(detail.value))}
      placeholder={DATE_RANGE_PLACEHOLDER}
      dateOnly={true}
      disabled={disabled}
      relativeOptions={allowAllTime ? [...PRESETS, ALL_TIME_OPTION] : PRESETS}
      isValidRange={(range) => {
        if (range?.type === 'absolute' && new Date(range.startDate) > new Date(range.endDate)) {
          return { valid: false, errorMessage: 'Start date must be before end date' };
        }
        return { valid: true };
      }}
      i18nStrings={{
        todayAriaLabel: 'Today',
        nextMonthAriaLabel: 'Next month',
        previousMonthAriaLabel: 'Previous month',
        customRelativeRangeDurationLabel: 'Duration',
        customRelativeRangeDurationPlaceholder: 'Enter duration',
        customRelativeRangeOptionLabel: 'Custom range',
        customRelativeRangeOptionDescription: 'Set a custom range in the past',
        customRelativeRangeUnitLabel: 'Unit of time',
        formatRelativeRange: (range) =>
          range.key === ALL_TIME_KEY ? 'All time' : `Last ${range.amount} ${formatUnit(range.unit, range.amount)}`,
        formatUnit,
        relativeModeTitle: 'Relative range',
        absoluteModeTitle: 'Absolute range',
        relativeRangeSelectionHeading: 'Choose a range',
        startDateLabel: 'Start date',
        endDateLabel: 'End date',
        startTimeLabel: 'Start time',
        endTimeLabel: 'End time',
        clearButtonLabel: 'Clear',
        cancelButtonLabel: 'Cancel',
        applyButtonLabel: 'Apply',
      }}
    />
  );
}
