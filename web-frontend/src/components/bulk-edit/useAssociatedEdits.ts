import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { TableProps } from '@cloudscape-design/components/table';
import { BulkEditService, type BulkChanges, type BulkEntity } from '../../services/api/bulk-edit.service';
import { useNotification } from '../../hooks/useNotification';
import { errorMessage } from './useBulkEdit';

/**
 * Queries whose results show activities, participants, venues or the records linking them, by the first element of
 * their keys. Any of them may show a record edited in a table of associated records.
 */
const RELATED_QUERIES = new Set<unknown>([
    'activities',
    'activity',
    'activity-participants',
    'activity-venues',
    'activityVenues',
    'participants',
    'participant',
    'participantActivities',
    'participantAddressHistory',
    'venues',
    'venue',
    'venueActivities',
    'venueParticipants',
]);

/** Saves an inline edit of a column: the change to save, or undefined when there is nothing to save. */
export type SaveCell<T> = (value: unknown, item: T) => Promise<unknown> | undefined;

/**
 * Saves the fields of one activity, participant or venue through the bulk endpoint, with its version so that
 * concurrent changes are detected. Tables of associated records are not lists, so the global geographic filter does
 * not apply to them; the user's own geographic authorization still does.
 */
export async function saveRecord<E extends BulkEntity, T extends { id: string; version: number }>(
    entity: E,
    record: T,
    changes: BulkChanges[E],
): Promise<T> {
    const { items } = await BulkEditService.update<E, T>(entity, [record.id], changes, {
        versions: { [record.id]: record.version },
        geographicAreaId: null,
    });
    return items[0];
}

/**
 * Inline cell edits for a table of associated records (on an activity's, participant's or venue's view or edit page).
 *
 * Each column saves through its own function: a record's fields through `saveRecord`, a link record (history,
 * assignment) through its endpoint. The cell stays busy until `refresh` has reloaded the table, so it closes on the
 * saved value. Other cached data showing these records is marked stale without being refetched, so that an edit
 * page's unsaved fields are never reset by a refetch of its record.
 */
export function useAssociatedEdits<T>({ refresh }: { refresh: () => Promise<unknown> }) {
    const queryClient = useQueryClient();
    const { showNotification } = useNotification();

    return useCallback(
        (save: Record<string, SaveCell<T>>): TableProps.SubmitEditFunction<T> =>
            async (item, column, value) => {
                if (value === undefined || !column.id) return; // opened and closed without a change
                // CloudScape shows a validation error but saves anyway; the error stays shown in the cell.
                if (column.editConfig?.validation?.(item, value)) throw new Error('Invalid value');
                try {
                    const saving = save[column.id]?.(value, item);
                    if (!saving) return;
                    await saving;
                    await refresh();
                } catch (error) {
                    showNotification('error', errorMessage(error), 'Not saved');
                    throw error; // keeps the cell open so the value is not lost
                }
                void queryClient.invalidateQueries({
                    predicate: ({ queryKey }) => RELATED_QUERIES.has(queryKey[0]),
                    refetchType: 'none',
                });
            },
        [queryClient, refresh, showNotification],
    );
}
