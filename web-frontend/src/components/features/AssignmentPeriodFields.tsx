import FormField from '@cloudscape-design/components/form-field';
import DatePicker from '@cloudscape-design/components/date-picker';
import ColumnLayout from '@cloudscape-design/components/column-layout';
import { formatDate } from '../../utils/date.utils';

interface AssignmentPeriodFieldsProps {
  /** YYYY-MM-DD or empty (activity start) */
  effectiveFrom: string;
  /** YYYY-MM-DD or empty (activity end) */
  effectiveTo: string;
  onEffectiveFromChange: (value: string) => void;
  onEffectiveToChange: (value: string) => void;
  activityStartDate?: string | null;
  activityEndDate?: string | null;
  effectiveFromError?: string;
  effectiveToError?: string;
  disabled?: boolean;
}

/** Local calendar date as YYYY-MM-DD (DatePicker passes local-midnight Dates). */
function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Joined / Left date pickers for an activity assignment's participation period.
 * Leaving a date empty means the participant was associated with the activity
 * from its start and/or until its end.
 */
export function AssignmentPeriodFields({
  effectiveFrom,
  effectiveTo,
  onEffectiveFromChange,
  onEffectiveToChange,
  activityStartDate,
  activityEndDate,
  effectiveFromError,
  effectiveToError,
  disabled = false,
}: AssignmentPeriodFieldsProps) {
  const start = formatDate(activityStartDate);
  const end = formatDate(activityEndDate);

  return (
    <ColumnLayout columns={2}>
      <FormField
        label="Joined"
        errorText={effectiveFromError}
        constraintText={start ? `Optional. Leave empty for activity start (${start})` : 'Optional. Leave empty for activity start'}
      >
        <DatePicker
          value={effectiveFrom}
          onChange={({ detail }) => onEffectiveFromChange(detail.value)}
          placeholder="YYYY-MM-DD"
          isDateEnabled={(date) => {
            const iso = toLocalIsoDate(date);
            if (start && iso < start) return false;
            if (end && iso > end) return false;
            return true;
          }}
          disabled={disabled}
          openCalendarAriaLabel={(selected) => 'Choose joined date' + (selected ? `, selected date is ${selected}` : '')}
        />
      </FormField>
      <FormField
        label="Left"
        errorText={effectiveToError}
        constraintText={
          end
            ? `Optional. Leave empty for activity end (${end})`
            : 'Optional. Leave empty if still participating'
        }
      >
        <DatePicker
          value={effectiveTo}
          onChange={({ detail }) => onEffectiveToChange(detail.value)}
          placeholder="YYYY-MM-DD"
          isDateEnabled={(date) => {
            const iso = toLocalIsoDate(date);
            const lowerBound = effectiveFrom || start;
            if (lowerBound && iso < lowerBound) return false;
            if (end && iso > end) return false;
            return true;
          }}
          disabled={disabled}
          openCalendarAriaLabel={(selected) => 'Choose left date' + (selected ? `, selected date is ${selected}` : '')}
        />
      </FormField>
    </ColumnLayout>
  );
}
