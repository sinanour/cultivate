import { useCallback, useState } from 'react';
import type { TableProps } from '@cloudscape-design/components/table';
import type { ListSort } from '../utils/list-sort.utils';

/**
 * Server-side sorting of a paginated list table by one column at a time.
 *
 * A column is sortable when it has a `sortingField`, which is its name in the API's `sortBy` parameter. The server
 * sorts the whole list, not only the rows of the current page.
 */
export function useListSorting<T>({
    defaultSort,
    onChange,
}: {
    /** How the server sorts when not asked for anything else, to show in the table; undefined if not by a column. */
    defaultSort: ListSort | undefined;
    /** Called when the user sorts. The list should return to page 1, as the rows of every page change. */
    onChange: () => void;
}) {
    const [sort, setSort] = useState<ListSort>();
    const shown = sort ?? defaultSort;

    const onSortingChange = useCallback<NonNullable<TableProps<T>['onSortingChange']>>(
        ({ detail }) => {
            const by = detail.sortingColumn.sortingField;
            if (!by) return;
            setSort({ by, order: detail.isDescending ? 'desc' : 'asc' });
            onChange();
        },
        [onChange]
    );

    return {
        /** The sort the user chose, to include in the request and query key; undefined for the default. */
        sort,
        tableProps: {
            sortingColumn: shown && { sortingField: shown.by },
            sortingDescending: shown?.order === 'desc',
            onSortingChange,
        },
    };
}
