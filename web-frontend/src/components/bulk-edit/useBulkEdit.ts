import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { TableProps } from '@cloudscape-design/components/table';
import { BulkEditService, type BulkChanges, type BulkEntity } from '../../services/api/bulk-edit.service';
import { useGlobalGeographicFilter } from '../../hooks/useGlobalGeographicFilter';
import { useNotification } from '../../hooks/useNotification';

const NO_ITEMS: never[] = [];

interface Versioned {
    id: string;
    version: number;
}

interface PaginatedData<T> {
    data: T[];
    pagination: unknown;
}

/** Maps an inline edit of a column to the changes to save, or undefined to save nothing. */
export type InlineChanges<T, E extends BulkEntity> = Record<string, (value: unknown, item: T) => BulkChanges[E] | undefined>;

export const pluralize = (count: number, singular: string, plural: string) =>
    `${count.toLocaleString()} ${count === 1 ? singular : plural}`;

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Something went wrong';
}

/**
 * Selection, inline cell edits, bulk edits and bulk deletes for a list table.
 *
 * Every save goes through the bulk endpoints with the rows' versions and the global geographic filter, so the
 * server confines it to what the user may edit and detects concurrent changes. The selection is cleared when
 * the page, filters (`resetOn`) or global geographic area change, so an action only ever targets rows the user
 * is looking at.
 */
export function useBulkEdit<T extends Versioned, E extends BulkEntity>({
    entity,
    queryKey,
    resetOn,
}: {
    entity: E;
    /** The first element of the list's React Query key. */
    queryKey: string;
    resetOn: unknown[];
}) {
    const queryClient = useQueryClient();
    const { selectedGeographicAreaId } = useGlobalGeographicFilter();
    const { showNotification } = useNotification();
    // The selection belongs to one page/filter/area combination; a new combination starts empty.
    const resetKey = JSON.stringify([...resetOn, selectedGeographicAreaId]);
    const [selection, setSelection] = useState<{ key: string; items: T[] }>({ key: resetKey, items: [] });
    const selectedItems = selection.key === resetKey ? selection.items : NO_ITEMS;
    const setSelectedItems = useCallback((items: T[]) => setSelection({ key: resetKey, items }), [resetKey]);

    /** Show saved rows at once (keeping list-only fields), then refetch in the background. */
    const mergeSaved = useCallback(
        (saved: T[]) => {
            const byId = new Map(saved.map((item) => [item.id, item]));
            const merge = (item: T) => (byId.has(item.id) ? { ...item, ...byId.get(item.id)! } : item);
            queryClient.setQueriesData<PaginatedData<T>>({ queryKey: [queryKey] }, (old) =>
                old && Array.isArray(old.data) ? { ...old, data: old.data.map(merge) } : old
            );
            setSelection((current) => ({ ...current, items: current.items.map(merge) }));
            void queryClient.invalidateQueries({ queryKey: [queryKey] });
        },
        [queryClient, queryKey]
    );

    const update = useCallback(
        async (items: T[], changes: BulkChanges[E]) => {
            const result = await BulkEditService.update<E, T>(entity, items.map((i) => i.id), changes, {
                versions: Object.fromEntries(items.map((i) => [i.id, i.version])),
                geographicAreaId: selectedGeographicAreaId,
            });
            mergeSaved(result.items);
            return result;
        },
        [entity, mergeSaved, selectedGeographicAreaId]
    );

    const remove = useCallback(
        async (items: T[]) => {
            const result = await BulkEditService.remove(entity, items.map((i) => i.id), selectedGeographicAreaId);
            setSelection({ key: resetKey, items: [] });
            await queryClient.invalidateQueries({ queryKey: [queryKey] });
            return result;
        },
        [entity, queryClient, queryKey, resetKey, selectedGeographicAreaId]
    );

    /** A Table submitEdit that saves one cell through the bulk endpoint. */
    const submitEdit = useCallback(
        (toChanges: InlineChanges<T, E>): TableProps.SubmitEditFunction<T> =>
            async (item, column, value) => {
                if (value === undefined || !column.id) return; // opened and closed without a change
                // CloudScape shows a validation error but saves anyway; the error stays shown in the cell.
                if (column.editConfig?.validation?.(item, value)) throw new Error('Invalid value');
                const changes = toChanges[column.id]?.(value, item);
                if (!changes) return;
                try {
                    await update([item], changes);
                } catch (error) {
                    showNotification('error', errorMessage(error), 'Not saved');
                    throw error; // keeps the cell open so the value is not lost
                }
            },
        [showNotification, update]
    );

    return { selectedItems, setSelectedItems, update, remove, submitEdit };
}
