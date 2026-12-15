import { useMemo } from 'react';
import { DayFilterForm } from '../components/common/DayFilterForm';
import type { FilterProperty } from '../components/common/FilterGroupingPanel';
import {
    BLANK_VALUE,
    DATE_OPERATORS,
    ENUM_OPERATORS,
    getFilterValues,
    TEXT_OPERATORS,
    type ColumnFilter,
    type FilterableList,
} from '../utils/column-filters';

const dateOperators = DATE_OPERATORS.map((operator) => ({ operator, form: DayFilterForm, match: 'date' as const }));

const matches = (value: string, text: string) => !text || value.toLowerCase().includes(text.toLowerCase());

/**
 * Filter panel properties for the columns of a list: text columns offer the values they hold, enumerated ones their
 * values, and dates a date picker. Columns that can be blank also offer `BLANK_VALUE`.
 */
export function useColumnFilterProperties(
    list: FilterableList,
    columns: ColumnFilter[],
    geographicAreaId?: string | null
): FilterProperty[] {
    return useMemo(
        () =>
            columns.map((column): FilterProperty => ({
                key: column.key,
                propertyLabel: column.label,
                groupValuesLabel: `${column.label} values`,
                operators: column.kind === 'text' ? TEXT_OPERATORS : column.kind === 'enum' ? ENUM_OPERATORS : dateOperators,
                // Choosing a text column and typing finds the text anywhere in it
                defaultOperator: column.kind === 'text' ? ':' : undefined,
                loadItems: async (text: string) => {
                    let values: string[] = [];
                    if (column.kind === 'enum') {
                        values = (column.options ?? []).map(({ label }) => label).filter((label) => matches(label, text));
                    } else if (column.kind === 'text' && column.suggest !== false) {
                        values = await getFilterValues(list, column.field, text, geographicAreaId);
                    }
                    if (column.canBeBlank && matches(BLANK_VALUE, text)) values = [BLANK_VALUE, ...values];
                    return values.map((value) => ({ propertyKey: column.key, value, label: value }));
                },
            })),
        [list, columns, geographicAreaId]
    );
}
