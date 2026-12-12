/** The column to sort a list by, as named by the API, and the direction. */
export interface ListSort {
    by: string;
    order: 'asc' | 'desc';
}

/** Add a sort to the query parameters of a list request. */
export function appendSortParams(params: URLSearchParams, sort: ListSort | undefined): void {
    if (!sort) return;
    params.append('sortBy', sort.by);
    params.append('sortOrder', sort.order);
}
