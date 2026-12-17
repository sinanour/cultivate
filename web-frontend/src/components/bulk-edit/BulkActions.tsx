import { useState } from 'react';
import ButtonDropdown, { type ButtonDropdownProps } from '@cloudscape-design/components/button-dropdown';
import type { IconProps } from '@cloudscape-design/components/icon';
import { ConfirmationDialog } from '../common/ConfirmationDialog';
import { useNotification } from '../../hooks/useNotification';
import { errorMessage, pluralize } from './useBulkEdit';
import { ContextMenuDropdown, type RowContextMenuState } from './RowContextMenu';

/** An action on one record, offered after Merge and enabled when exactly one row is selected. */
export interface SingleRecordAction {
    id: string;
    text: string;
    iconName?: IconProps.Name;
    onClick: () => void;
}

interface BulkActionsProps {
    count: number;
    noun: [singular: string, plural: string];
    /** Open the selected record's edit page (offered when exactly one row is selected). */
    onEdit: () => void;
    /** Merge the selected record with another, or the two selected records (offered when one or two rows are selected). */
    onMerge: () => void;
    /** More actions on the one selected record, such as moving everyone out of a venue. */
    singleRecordActions?: SingleRecordAction[];
    /** Set the same values on every selected record. */
    onSetValues: () => void;
    onDelete: () => Promise<unknown>;
    /** What else removing the records removes, or why it may be refused. */
    deleteWarning: string;
    /** The rows' context menu, which offers the same items, from `useRowContextMenu`. */
    contextMenu?: RowContextMenuState;
}

/**
 * "Actions" menu for the selected rows of a list table. Edit opens the record's edit page, like each row's
 * Edit button; Merge opens the dialog for merging the record with another, or two selected records with each other; "Set values" changes the same fields on every selected record; Remove deletes them.
 * The rows' context menu offers the same items, in the same places.
 */
export function BulkActions({ count, noun, onEdit, onMerge, singleRecordActions = [], onSetValues, onDelete, deleteWarning, contextMenu }: BulkActionsProps) {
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

    const items: ButtonDropdownProps.Items = [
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
        ...singleRecordActions.map((action) => ({
            id: `single:${action.id}`,
            text: action.text,
            iconName: action.iconName,
            disabled: count !== 1,
            disabledReason: `Select one ${noun[0]} to ${action.text.charAt(0).toLowerCase()}${action.text.slice(1)}`,
        })),
        { id: 'set', text: `Set values on ${subject}…`, iconName: 'settings' },
        { id: 'delete', text: `Remove ${subject}…`, iconName: 'remove' },
    ];
    const onItemClick: ButtonDropdownProps['onItemClick'] = ({ detail }) => {
        if (detail.id === 'edit') onEdit();
        else if (detail.id === 'merge') onMerge();
        else if (detail.id.startsWith('single:')) singleRecordActions.find((a) => `single:${a.id}` === detail.id)?.onClick();
        else if (detail.id === 'set') onSetValues();
        else setConfirming(true);
    };

    return (
        <>
            <ButtonDropdown
                disabled={count === 0}
                loading={deleting}
                expandToViewport
                ariaLabel={count === 0 ? 'Select rows to edit them together' : `Actions for ${subject}`}
                items={items}
                onItemClick={onItemClick}
            >
                {count === 0 ? 'Actions' : `Actions (${count.toLocaleString()})`}
            </ButtonDropdown>
            {contextMenu && (
                <ContextMenuDropdown menu={contextMenu} items={items} onItemClick={onItemClick} ariaLabel={`Actions for ${subject}`} />
            )}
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
