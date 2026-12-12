import ButtonDropdown from '@cloudscape-design/components/button-dropdown';

interface SingleRowActionsProps<T> {
    selectedItems: T[];
    /** What one row is, e.g. "population". */
    noun: string;
    onEdit: (item: T) => void;
    onMerge: (item: T) => void;
    onDelete: (item: T) => void;
    /** Why a record cannot be removed, if it cannot. */
    deleteDisabledReason?: (item: T) => string | undefined;
}

/** "Actions" menu for a table whose actions, the same as each row's own, all apply to exactly one selected row. */
export function SingleRowActions<T>({ selectedItems, noun, onEdit, onMerge, onDelete, deleteDisabledReason }: SingleRowActionsProps<T>) {
    const count = selectedItems.length;
    const item = count === 1 ? selectedItems[0] : undefined;
    const disabledUnlessOne = (verb: string) => ({ disabled: !item, disabledReason: `Select one ${noun} to ${verb}` });
    const deleteReason = item && deleteDisabledReason?.(item);
    return (
        <ButtonDropdown
            disabled={count === 0}
            expandToViewport
            ariaLabel={count === 0 ? `Select one ${noun} to act on it` : `Actions for ${count} selected`}
            items={[
                { id: 'edit', text: 'Edit', iconName: 'edit', ...disabledUnlessOne('edit it') },
                { id: 'merge', text: 'Merge', iconName: 'shrink', ...disabledUnlessOne('merge it with another') },
                {
                    id: 'remove',
                    text: 'Remove',
                    iconName: 'remove',
                    ...(deleteReason ? { disabled: true, disabledReason: deleteReason } : disabledUnlessOne('remove it')),
                },
            ]}
            onItemClick={({ detail }) => {
                if (!item) return;
                if (detail.id === 'edit') onEdit(item);
                else if (detail.id === 'merge') onMerge(item);
                else onDelete(item);
            }}
        >
            {count === 0 ? 'Actions' : `Actions (${count.toLocaleString()})`}
        </ButtonDropdown>
    );
}
