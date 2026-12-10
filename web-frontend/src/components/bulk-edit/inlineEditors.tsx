import type { ReactNode } from 'react';
import Input from '@cloudscape-design/components/input';
import Select, { type SelectProps } from '@cloudscape-design/components/select';
import DatePicker from '@cloudscape-design/components/date-picker';
import type { TableProps } from '@cloudscape-design/components/table';

/** Inline-edit configurations for CloudScape table columns (see useBulkEdit for saving). */

const base = (label: string) => ({
    ariaLabel: label,
    editIconAriaLabel: 'editable',
    errorIconAriaLabel: `${label} error`,
});

export function textEdit<T>(
    label: string,
    get: (item: T) => string | null | undefined,
    options: { required?: boolean; maxLength?: number; validate?: (value: string) => string | undefined } = {}
): TableProps.EditConfig<T> {
    return {
        ...base(label),
        validation: (_item, value) => {
            if (value === undefined) return undefined;
            const v = String(value).trim();
            if (options.required && !v) return `${label} is required`;
            if (options.maxLength && v.length > options.maxLength) return `At most ${options.maxLength} characters`;
            return v ? options.validate?.(v) : undefined;
        },
        editingCell: (item, { currentValue, setValue }) => (
            <Input
                autoFocus
                value={(currentValue as string | undefined) ?? get(item) ?? ''}
                onChange={({ detail }) => setValue(detail.value)}
            />
        ),
    };
}

export function selectEdit<T>(
    label: string,
    options: SelectProps.Option[],
    get: (item: T) => string | null | undefined
): TableProps.EditConfig<T> {
    return {
        ...base(label),
        editingCell: (item, { currentValue, setValue }) => {
            const value = (currentValue as string | undefined) ?? get(item) ?? '';
            return (
                <Select
                    autoFocus
                    expandToViewport
                    selectedOption={options.find((o) => o.value === value) ?? null}
                    options={options}
                    onChange={({ detail }) => setValue(detail.selectedOption.value ?? '')}
                />
            );
        },
    };
}

/** YYYY-MM-DD (or empty) from an ISO date-time. */
export const toDay = (value: string | null | undefined) => (value ? value.slice(0, 10) : '');

const VALID_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Narrowest date picker whose calendar still shows a whole month. */
const DATE_EDITOR_MIN_WIDTH = 250;

export function dateEdit<T>(
    label: string,
    get: (item: T) => string | null | undefined,
    options: { required?: boolean; validate?: (value: string, item: T) => string | undefined } = {}
): TableProps.EditConfig<T> {
    return {
        ...base(label),
        constraintText: options.required ? 'YYYY/MM/DD' : 'YYYY/MM/DD. Leave empty to clear.',
        validation: (item, value) => {
            if (value === undefined) return undefined;
            const v = String(value);
            if (!v) return options.required ? `${label} is required` : undefined;
            if (!VALID_DAY.test(v) || Number.isNaN(Date.parse(v))) return 'Enter a complete date';
            return options.validate?.(v, item);
        },
        editingCell: (item, { currentValue, setValue }) => (
            // The calendar is as wide as the date picker, so keep the picker wide enough for a whole month
            // (the column widens while the cell is edited) and render the calendar outside the table, so the
            // row does not clip it.
            <div style={{ minInlineSize: DATE_EDITOR_MIN_WIDTH }}>
            <DatePicker
                autoFocus
                expandToViewport
                placeholder="YYYY/MM/DD"
                value={(currentValue as string | undefined) ?? toDay(get(item))}
                onChange={({ detail }) => setValue(detail.value)}
                openCalendarAriaLabel={(selected) => `Choose ${label.toLowerCase()}${selected ? `, selected date is ${selected}` : ''}`}
            />
            </div>
        ),
    };
}

/** Changes from a text edit: trimmed, and empty means null for optional fields. */
export const textValue = (value: unknown) => String(value).trim();
export const optionalText = (value: unknown) => textValue(value) || null;

/** An editor rendered by a component of your own (e.g. a picker that loads its options). */
export function customEdit<T>(
    label: string,
    get: (item: T) => string | null | undefined,
    render: (value: string, setValue: (value: string) => void) => ReactNode,
    options: { required?: boolean } = {}
): TableProps.EditConfig<T> {
    return {
        ...base(label),
        validation: (_item, value) => (options.required && value !== undefined && !value ? `${label} is required` : undefined),
        editingCell: (item, { currentValue, setValue }) => render((currentValue as string | undefined) ?? get(item) ?? '', setValue),
    };
}

/** A column that cannot be edited inline; the cell shows a lock with the reason. */
export function readOnlyEdit<T>(label: string, reason: string): TableProps.EditConfig<T> {
    return {
        ...base(label),
        disabledReason: () => reason,
        editingCell: () => null,
    };
}
