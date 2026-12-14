import { useState } from 'react';
import ButtonDropdown from '@cloudscape-design/components/button-dropdown';
import { ConfirmationDialog } from '../common/ConfirmationDialog';
import { useNotification } from '../../hooks/useNotification';
import { errorMessage, pluralize } from './useBulkEdit';

interface BulkActionsProps {
    count: number;
    noun: [singular: string, plural: string];
    /** Open the selected record's edit page (offered when exactly one row is selected). */
    onEdit: () => void;
    /** Merge the selected record with another, or the two selected records (offered when one or two rows are selected). */
    onMerge: () => void;
    /** Set the same values on every selected record. */
    onSetValues: () => void;
    onDelete: () => Promise<unknown>;
    /** What else removing the records removes, or why it may be refused. */
    deleteWarning: string;
}

/**
 * "Actions" menu for the selected rows of a list table. Edit opens the record's edit page, like each row's
 * Edit button; Merge opens the dialog for merging the record with another, or two selected records with each other; "Set values" changes the same fields on every selected record; Remove deletes them.
 */
export function BulkActions({ count, noun, onEdit, onMerge, onSetValues, onDelete, deleteWarning }: BulkActionsProps) {
    const { showNotification } = useNotification();
    const [confirming, setConfirming] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const subject = pluralize(count, ...noun);

    const confirmDelete = async () => {
        setDeleting(true);
        try {
            await onDelete();
            showNotification('success', `Removed ${subject}.`);
        } catch (error) {
            showNotification('error', errorMessage(error), 'Nothing was removed');
        } finally {
            setDeleting(false);
            setConfirming(false);
        }
    };

    return (
        <>
            <ButtonDropdown
                disabled={count === 0}
                loading={deleting}
                expandToViewport
                ariaLabel={count === 0 ? 'Select rows to edit them together' : `Actions for ${subject}`}
                items={[
                    {
                        id: 'edit',
                        text: 'Edit',
                        iconName: 'edit',
                        disabled: count !== 1,
                        disabledReason: `Select one ${noun[0]} to open its edit page`,
                    },
                    {
                        id: 'merge',
                        text: 'Merge',
                        iconName: 'shrink',
                        disabled: count !== 1 && count !== 2,
                        disabledReason: `Select one or two ${noun[1]} to merge`,
                    },
                    { id: 'set', text: `Set values on ${subject}…`, iconName: 'settings' },
                    { id: 'delete', text: `Remove ${subject}…`, iconName: 'remove' },
                ]}
                onItemClick={({ detail }) => {
                    if (detail.id === 'edit') onEdit();
                    else if (detail.id === 'merge') onMerge();
                    else if (detail.id === 'set') onSetValues();
                    else setConfirming(true);
                }}
            >
                {count === 0 ? 'Actions' : `Actions (${count.toLocaleString()})`}
            </ButtonDropdown>
            <ConfirmationDialog
                visible={confirming}
                title={`Remove ${subject}`}
                message={`Remove ${subject}? ${deleteWarning}`}
                confirmLabel="Remove"
                cancelLabel="Cancel"
                variant="destructive"
                onConfirm={confirmDelete}
                onCancel={() => setConfirming(false)}
            />
        </>
    );
}
