import type { PropertyFilterProps } from '@cloudscape-design/components/property-filter';
import { ApiClient } from '../services/api/api.client';

/**
 * Filtering the venue, participant and activity lists by their columns.
 *
 * Each filter token names a column, an operator and a value. The API takes them as
 * `filter[<column>][<operator>]=<value>`: positive operators match rows that meet any of their values, negative ones
 * rows that meet none of them, including rows without a value. Text is compared without regard to case, and dates are
 * days as the lists show them.
 */

export type ColumnFilterKind = 'text' | 'enum' | 'date';

export interface ColumnFilter {
    /** The key of the filter property, also in the page's URL. */
    key: string;
    /** The column, as the API names it. */
    field: string;
    label: string;
    kind: ColumnFilterKind;
    /** Whether rows can lack a value, so that the values offered include `BLANK_VALUE`. */
    canBeBlank?: boolean;
    /** The values of an enumerated column, and how they are shown. */
    options?: ReadonlyArray<{ value: string; label: string }>;
    /** Whether a text column offers the values it holds as suggestions. By default it does. */
    suggest?: boolean;
    /**
     * Whether text typed without choosing a property filters this column: the column that names the rows. Such text
     * is found anywhere in it ("contains"), or, with "does not contain", nowhere.
     */
    freeText?: boolean;
}

/** The value of a token for rows without a value: "Email = (Blank)", or "Email != (Blank)" for those with one. */
export const BLANK_VALUE = '(Blank)';

/** The operators of each kind of column, in the filter panel. */
export const TEXT_OPERATORS: PropertyFilterProps.ComparisonOperator[] = ['=', '!=', ':', '!:', '^', '!^'];
export const ENUM_OPERATORS: PropertyFilterProps.ComparisonOperator[] = ['=', '!='];
export const DATE_OPERATORS: PropertyFilterProps.ComparisonOperator[] = ['=', '!=', '<', '<=', '>', '>='];

/** The operators of the filter panel, as the API and the page's URL name them. */
export const OPERATOR_NAMES: Partial<Record<string, string>> = {
    '=': 'eq',
    '!=': 'ne',
    ':': 'contains',
    '!:': 'notContains',
    '^': 'startsWith',
    '!^': 'notStartsWith',
    '<': 'lt',
    '<=': 'lte',
    '>': 'gt',
    '>=': 'gte',
};

/** The column filters to send to the API: values by operator name by column. */
export type ApiColumnFilters = Record<string, Record<string, string[]>>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The value of an enumerated column that a token stands for, given either as shown or as the API names it. */
function enumValue(column: ColumnFilter, value: string): string | undefined {
    const wanted = value.toLowerCase();
    return column.options?.find((option) => option.label.toLowerCase() === wanted || option.value.toLowerCase() === wanted)
        ?.value;
}

/** The column filters among a query's tokens, for the API. Tokens of other properties are left out. */
export function toApiColumnFilters(query: PropertyFilterProps.Query, columns: ColumnFilter[]): ApiColumnFilters {
    const filters: ApiColumnFilters = {};
    const add = (field: string, operator: string, value: string) => {
        const values = ((filters[field] ??= {})[operator] ??= []);
        if (!values.includes(value)) values.push(value);
    };

    const freeTextColumn = columns.find((column) => column.freeText && column.kind === 'text');
    for (const token of query.tokens) {
        const column = token.propertyKey
            ? columns.find(({ key }) => key === token.propertyKey)
            : (token.operator === ':' || token.operator === '!:') && freeTextColumn;
        const value = String(token.value ?? '').trim();
        if (!column || !value) continue;

        if (column.canBeBlank && value === BLANK_VALUE && (token.operator === '=' || token.operator === '!=')) {
            // The last of such tokens wins: a column cannot be both blank and not
            (filters[column.field] ??= {}).blank = [token.operator === '=' ? 'true' : 'false'];
            continue;
        }

        const operator = OPERATOR_NAMES[token.operator];
        if (!operator) continue;
        if (column.kind === 'enum') {
            const known = enumValue(column, value);
            if (known) add(column.field, operator, known);
        } else if (column.kind === 'date') {
            if (DAY.test(value)) add(column.field, operator, value);
        } else {
            add(column.field, operator, value);
        }
    }
    return filters;
}

/**
 * Add a list's filter parameter to a request: `filter[<name>]=<value>` for the older filters, and
 * `filter[<column>][<operator>]=<value>`, once for each value, for the column filters.
 */
export function appendFilterParams(params: URLSearchParams, filter: Record<string, unknown> | undefined): void {
    for (const [key, value] of Object.entries(filter ?? {})) {
        if (value === undefined || value === null) continue;
        if (typeof value === 'object' && !Array.isArray(value)) {
            for (const [operator, values] of Object.entries(value)) {
                if (values === undefined || values === null) continue;
                for (const each of Array.isArray(values) ? values : [values]) {
                    params.append(`filter[${key}][${operator}]`, String(each));
                }
            }
        } else if (Array.isArray(value)) {
            params.append(`filter[${key}]`, value.join(','));
        } else {
            params.append(`filter[${key}]`, String(value));
        }
    }
}

export type FilterableList = 'participants' | 'activities' | 'venues';

/** Up to `limit` distinct values of a list column that contain `search`, among the rows the user may see. */
export function getFilterValues(
    list: FilterableList,
    column: string,
    search: string,
    geographicAreaId?: string | null,
    limit = 20
): Promise<string[]> {
    const params = new URLSearchParams({ column, search, limit: String(limit) });
    if (geographicAreaId) params.append('geographicAreaId', geographicAreaId);
    return ApiClient.get<string[]>(`/${list}/filter-values?${params}`);
}

/** The age cohorts, to filter lists by. */
export const AGE_COHORT_FILTER_OPTIONS = ['Child', 'Junior Youth', 'Youth', 'Young Adult', 'Adult', 'Unknown', 'Deceased'].map(
    (cohort) => ({ value: cohort, label: cohort })
);

/** The options of a select, as the values of an enumerated column to filter by. */
export function toFilterOptions(options: ReadonlyArray<{ value?: string; label?: string }>): Array<{ value: string; label: string }> {
    return options.map(({ value = '', label }) => ({ value, label: label ?? value }));
}
