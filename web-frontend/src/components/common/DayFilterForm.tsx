import DatePicker from '@cloudscape-design/components/date-picker';
import FormField from '@cloudscape-design/components/form-field';
import type { PropertyFilterProps } from '@cloudscape-design/components/property-filter';

/** The form of a filter token whose value is a day. */
export function DayFilterForm({ value, onChange }: PropertyFilterProps.ExtendedOperatorFormProps<string>) {
    return (
        <FormField>
            <DatePicker
                value={value ?? ''}
                onChange={(event) => onChange(event.detail.value)}
                placeholder="YYYY/MM/DD"
                expandToViewport
            />
        </FormField>
    );
}
