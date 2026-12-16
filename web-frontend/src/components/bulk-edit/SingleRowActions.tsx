import ButtonDropdown, { type ButtonDropdownProps } from '@cloudscape-design/components/button-dropdown';
import { ContextMenuDropdown, type RowContextMenuState } from './RowContextMenu';

interface SingleRowActionsProps<T> {
    selectedItems: T[];
    /** What the rows are, e.g. "population" and "populations". */
    noun: [singular: string, plural: string];
    onEdit: (item: T) => void;
    /** Merge the one selected record with another, or the two selected records. */
    onMerge: (items: T[]) => void;
    onDelete: (item: T) => void;
    /** Why a record cannot be removed, if it cannot. */
    deleteDisabledReason?: (item: T) => string | undefined;
    /** The rows' context menu, which offers the same items, from `useRowContextMenu`. */
    contextMenu?: RowContextMenuState;
}

/**
 * "Actions" menu for a table whose actions, the same as each row's own, apply to one selected row. Merge also
 * applies to two, merging them with each other. The rows' context menu offers the same items, in the same places.
 */
export function SingleRowActions<T>({ selectedItems, noun, onEdit, onMerge, onDelete, deleteDisabledReason, contextMenu }: SingleRowActionsProps<T>) {
    const count = selectedItems.length;
    const item = count === 1 ? selectedItems[0] : undefined;
    const disabledUnlessOne = (verb: string) => ({ disabled: !item, disabledReason: `Select one ${noun[0]} to ${verb}` });
    const deleteReason = item && deleteDisabledReason?.(item);
    const ariaLabel = count === 0 ? `Select ${noun[1]} to act on them` : `Actions for ${count} selected`;

    const items: ButtonDropdownProps.Items = [
        { id: 'edit', text: 'Edit', iconName: 'edit', ...disabledUnlessOne('edit it') },
        {
            id: 'merge',
            text: 'Merge',
            iconName: 'shrink',
            disabled: count !== 1 && count !== 2,
            disabledReason: `Select one or two ${noun[1]} to merge`,
        },
        {
            id: 'remove',
            text: 'Remove',
            iconName: 'remove',
            ...(deleteReason ? { disabled: true, disabledReason: deleteReason } : disabledUnlessOne('remove it')),
        },
    ];
    const onItemClick: ButtonDropdownProps['onItemClick'] = ({ detail }) => {
        if (detail.id === 'merge') onMerge(selectedItems);
        else if (!item) return;
        else if (detail.id === 'edit') onEdit(item);
        else onDelete(item);
    };

    return (
        <>
            <ButtonDropdown disabled={count === 0} expandToViewport ariaLabel={ariaLabel} items={items} onItemClick={onItemClick}>
                {count === 0 ? 'Actions' : `Actions (${count.toLocaleString()})`}
            </ButtonDropdown>
            {contextMenu && <ContextMenuDropdown menu={contextMenu} items={items} onItemClick={onItemClick} ariaLabel={ariaLabel} />}
        </>
    );
}
