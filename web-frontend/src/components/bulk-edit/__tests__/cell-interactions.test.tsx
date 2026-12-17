import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Table from '@cloudscape-design/components/table';
import Link from '@cloudscape-design/components/link';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { CellLink } from '../CellLink';
import { BulkActions } from '../BulkActions';
import { SingleRowActions } from '../SingleRowActions';
import { textEdit } from '../inlineEditors';

vi.mock('../../../hooks/useNotification', () => ({
    useNotification: () => ({ showNotification: vi.fn() }),
}));

interface Row {
    id: string;
    name: string;
}

function EditableTable({ wrapLink }: { wrapLink: boolean }) {
    return (
        <Table<Row>
            items={[{ id: '1', name: 'Community Hall' }]}
            submitEdit={vi.fn()}
            columnDefinitions={[
                {
                    id: 'name',
                    header: 'Name',
                    cell: (item) => {
                        const link = <Link href={`/venues/${item.id}`}>{item.name}</Link>;
                        return wrapLink ? <CellLink>{link}</CellLink> : link;
                    },
                    editConfig: textEdit<Row>('Name', (r) => r.name),
                },
            ]}
        />
    );
}

/*
 * jsdom has no layout, so it cannot reproduce the other half of the problem: in a browser, CloudScape's focus-ring
 * overlay covers the cell once the link has focus and swallows the click. CellLink.css makes that overlay
 * click-through for cells containing a CellLink (checked in Chrome: links follow, the rest of the cell edits).
 */
describe('links in inline-editable cells', () => {
    it('marks its cell so the focus-ring overlay lets clicks through', () => {
        const { container } = render(<EditableTable wrapLink />);
        expect(container.querySelector('td .cultivate-cell-link a')).not.toBeNull();
    });

    it('reproduces the problem: without CellLink, clicking the link opens the editor', () => {
        const { container } = render(<EditableTable wrapLink={false} />);
        fireEvent.click(screen.getByText('Community Hall'));
        expect(createWrapper(container).findTable()!.findEditingCell()).not.toBeNull();
    });

    it('follows the link instead of editing when the link is wrapped', () => {
        const { container } = render(<EditableTable wrapLink />);
        const link = screen.getByText('Community Hall').closest('a')!;
        const notPrevented = fireEvent.click(link);
        expect(notPrevented).toBe(true); // the browser still navigates
        expect(link.getAttribute('href')).toBe('/venues/1');
        expect(createWrapper(container).findTable()!.findEditingCell()).toBeNull();
    });

    it('still edits from the cell’s edit button', () => {
        const { container } = render(<EditableTable wrapLink />);
        const table = createWrapper(container).findTable()!;
        table.findEditCellButton(1, 1)!.click();
        expect(table.findEditingCell()).not.toBeNull();
    });
});

describe('BulkActions', () => {
    const open = (container: HTMLElement) => {
        const dropdown = createWrapper(container).findButtonDropdown()!;
        dropdown.openDropdown();
        return dropdown;
    };

    it('opens the edit page for exactly one selected row, like the row’s own Edit button', () => {
        const onEdit = vi.fn();
        const onSetValues = vi.fn();
        const first = render(
            <BulkActions count={2} noun={['venue', 'venues']} onEdit={onEdit} onMerge={vi.fn()} onSetValues={onSetValues} onDelete={vi.fn()} deleteWarning="" />
        );
        open(first.container).findItemById('edit')!.click();
        expect(onEdit).not.toHaveBeenCalled();
        first.unmount();

        const { container } = render(
            <BulkActions count={1} noun={['venue', 'venues']} onEdit={onEdit} onMerge={vi.fn()} onSetValues={onSetValues} onDelete={vi.fn()} deleteWarning="" />
        );
        open(container).findItemById('edit')!.click();
        expect(onEdit).toHaveBeenCalledTimes(1);
        expect(onSetValues).not.toHaveBeenCalled();
    });

    it('offers setting values on several rows as a separate action', () => {
        const onSetValues = vi.fn();
        const { container } = render(
            <BulkActions count={3} noun={['venue', 'venues']} onEdit={vi.fn()} onMerge={vi.fn()} onSetValues={onSetValues} onDelete={vi.fn()} deleteWarning="" />
        );
        const item = open(container).findItemById('set')!;
        expect(item.getElement().textContent).toContain('Set values on 3 venues');
        item.click();
        expect(onSetValues).toHaveBeenCalled();
    });

    it.each([[1, 1], [2, 1], [3, 0]])('with %i selected, Merge runs %i times', (count, calls) => {
        const onMerge = vi.fn();
        const { container } = render(
            <BulkActions count={count} noun={['venue', 'venues']} onEdit={vi.fn()} onMerge={onMerge} onSetValues={vi.fn()} onDelete={vi.fn()} deleteWarning="" />
        );
        open(container).findItemById('merge')!.click();
        expect(onMerge).toHaveBeenCalledTimes(calls);
    });

    it.each([[1, 1], [2, 0]])('with %i selected, an action on one record runs %i times', (count, calls) => {
        const onClick = vi.fn();
        const { container } = render(
            <BulkActions
                count={count}
                noun={['venue', 'venues']}
                onEdit={vi.fn()}
                onMerge={vi.fn()}
                singleRecordActions={[{ id: 'move', text: 'Move to new venue', onClick }]}
                onSetValues={vi.fn()}
                onDelete={vi.fn()}
                deleteWarning=""
            />
        );
        const item = open(container).findItemById('single:move')!;
        expect(item.getElement().textContent).toContain('Move to new venue');
        item.click();
        expect(onClick).toHaveBeenCalledTimes(calls);
    });
});

describe('SingleRowActions', () => {
    const show = (selectedItems: string[], deleteDisabledReason?: () => string) => {
        const handlers = { onEdit: vi.fn(), onMerge: vi.fn(), onDelete: vi.fn() };
        const { container } = render(
            <SingleRowActions selectedItems={selectedItems} noun={['population', 'populations']} deleteDisabledReason={deleteDisabledReason} {...handlers} />
        );
        const dropdown = createWrapper(container).findButtonDropdown()!;
        const choose = (id: string) => {
            dropdown.openDropdown();
            dropdown.findItemById(id)!.click();
        };
        return { ...handlers, dropdown, choose };
    };

    it('is disabled without a selection', () => {
        expect(show([]).dropdown.findNativeButton().getElement()).toBeDisabled();
    });

    it('merges the one selected row', () => {
        const { choose, onMerge } = show(['a']);
        choose('merge');
        expect(onMerge).toHaveBeenCalledExactlyOnceWith(['a']);
    });

    it('merges the two selected rows', () => {
        const { choose, onMerge } = show(['a', 'b']);
        choose('merge');
        expect(onMerge).toHaveBeenCalledExactlyOnceWith(['a', 'b']);
    });

    it.each(['edit', 'remove'])('does not %s with two rows selected', (id) => {
        const { choose, onEdit, onDelete } = show(['a', 'b']);
        choose(id);
        expect(onEdit).not.toHaveBeenCalled();
        expect(onDelete).not.toHaveBeenCalled();
    });

    it('does not merge with more than two rows selected', () => {
        const { choose, onMerge } = show(['a', 'b', 'c']);
        choose('merge');
        expect(onMerge).not.toHaveBeenCalled();
    });

    it('does not remove a row that cannot be removed', () => {
        const { choose, onDelete } = show(['a'], () => 'Predefined');
        choose('remove');
        expect(onDelete).not.toHaveBeenCalled();
    });
});
