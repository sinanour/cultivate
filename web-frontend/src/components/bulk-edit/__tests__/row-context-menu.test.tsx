import { useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import Table from '@cloudscape-design/components/table';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { BulkActions } from '../BulkActions';
import { SingleRowActions } from '../SingleRowActions';
import { useRowContextMenu } from '../useRowContextMenu';

vi.mock('../../../hooks/useNotification', () => ({
    useNotification: () => ({ showNotification: vi.fn() }),
}));

interface Row {
    id: string;
    name: string;
}

const ROWS: Row[] = [
    { id: '1', name: 'Community Hall' },
    { id: '2', name: 'Library' },
    { id: '3', name: 'Park' },
];

interface ListProps {
    initialSelection?: Row[];
    single?: boolean;
    enabled?: boolean;
    onEdit?: () => void;
    onSelectionShown?: (ids: string[]) => void;
}

function List({ initialSelection = [], single = false, enabled = true, onEdit = vi.fn(), onSelectionShown }: ListProps) {
    const [selectedItems, setSelectedItems] = useState<Row[]>(initialSelection);
    onSelectionShown?.(selectedItems.map(({ id }) => id));
    const rowMenu = useRowContextMenu<Row>({ enabled, selectedItems, onSelect: setSelectedItems, getId: (row) => row.id });
    return (
        <div {...rowMenu.areaProps}>
            <Table<Row>
                onRowContextMenu={rowMenu.onRowContextMenu}
                items={ROWS}
                trackBy="id"
                selectionType="multi"
                selectedItems={selectedItems}
                onSelectionChange={({ detail }) => setSelectedItems(detail.selectedItems)}
                columnDefinitions={[
                    { id: 'name', header: 'Name', cell: (row) => row.name },
                    { id: 'note', header: 'Note', cell: (row) => <input aria-label={`Note for ${row.name}`} /> },
                ]}
                header={
                    single ? (
                        <SingleRowActions
                            selectedItems={selectedItems}
                            noun={['venue', 'venues']}
                            onEdit={onEdit}
                            onMerge={vi.fn()}
                            onDelete={vi.fn()}
                            contextMenu={rowMenu.menu}
                        />
                    ) : (
                        <BulkActions
                            count={selectedItems.length}
                            noun={['venue', 'venues']}
                            onEdit={onEdit}
                            onMerge={vi.fn()}
                            onSetValues={vi.fn()}
                            onDelete={vi.fn()}
                            deleteWarning=""
                            contextMenu={rowMenu.menu}
                        />
                    )
                }
            />
        </div>
    );
}

/** The menus in the page: the header's "Actions" menu first, then the context menu if it is open. */
function menus() {
    return createWrapper(document.body).findAllButtonDropdowns();
}

function contextMenu() {
    const all = menus();
    return all.length > 1 ? all[all.length - 1] : null;
}

function menuItems(menu: ReturnType<typeof contextMenu>) {
    return menu!.findItems().map((item) => {
        const menuItem = item.getElement().querySelector('[role="menuitem"]')!;
        return {
            text: menuItem.querySelector('[class*="main-row"]')!.textContent,
            disabled: menuItem.getAttribute('aria-disabled') === 'true',
        };
    });
}

function selectedIds(container: HTMLElement) {
    const table = createWrapper(container).findTable()!;
    const rows = table.findRows().map((row) => row.getElement());
    return table.findSelectedRows().map((row) => ROWS[rows.indexOf(row.getElement())].id);
}

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('row context menu', () => {
    it('adds the row that was right-clicked to the selection, and opens the Actions menu there', () => {
        const { container } = render(<List initialSelection={[ROWS[0]]} />);
        const notPrevented = fireEvent.contextMenu(screen.getByText('Library'), { clientX: 120, clientY: 80 });

        expect(notPrevented).toBe(false);
        expect(selectedIds(container)).toEqual(['1', '2']);
        expect(menuItems(contextMenu())[2]).toEqual({ text: 'Set values on 2 venues…', disabled: false });
        const menu = contextMenu();
        expect(menu).not.toBeNull();
        expect(menu!.findOpenDropdown()).not.toBeNull();
        expect(menu!.getElement().closest<HTMLElement>('.cultivate-context-menu-anchor')!.style).toMatchObject({
            left: '120px',
            top: '80px',
        });
    });

    it('leaves the selection alone when the row is already selected', () => {
        const { container } = render(<List initialSelection={[ROWS[0], ROWS[2]]} />);
        fireEvent.contextMenu(screen.getByText('Park'));
        expect(selectedIds(container)).toEqual(['1', '3']);
    });

    it('offers the Actions menu items, the unavailable ones disabled, in the same order', () => {
        render(<List initialSelection={[ROWS[0], ROWS[1], ROWS[2]]} />);
        fireEvent.contextMenu(screen.getByText('Park'));
        expect(menuItems(contextMenu())).toEqual([
            { text: 'Edit', disabled: true },
            { text: 'Merge', disabled: true },
            { text: 'Set values on 3 venues…', disabled: false },
            { text: 'Remove 3 venues…', disabled: false },
        ]);

        // The header's menu, opened, lists the same
        const header = menus()[0];
        header.openDropdown();
        expect(menuItems(header)).toEqual(menuItems(contextMenu()));
    });

    it('mirrors the single-row Actions menu too', () => {
        render(<List single />);
        fireEvent.contextMenu(screen.getByText('Library'));
        expect(menuItems(contextMenu())).toEqual([
            { text: 'Edit', disabled: false },
            { text: 'Merge', disabled: false },
            { text: 'Remove', disabled: false },
        ]);
    });

    it('runs the chosen action and closes', async () => {
        const onEdit = vi.fn();
        render(<List onEdit={onEdit} />);
        fireEvent.contextMenu(screen.getByText('Library'));
        contextMenu()!.findItemById('edit')!.click();

        expect(onEdit).toHaveBeenCalledTimes(1);
        await act(async () => {}); // the menu closes once the MutationObserver has seen it
        expect(contextMenu()).toBeNull();
    });

    it('closes on Escape, leaving the selection', async () => {
        const { container } = render(<List />);
        fireEvent.contextMenu(screen.getByText('Library'));
        fireEvent.keyDown(contextMenu()!.findOpenDropdown()!.getElement(), { key: 'Escape', keyCode: 27 });

        await act(async () => {});
        expect(contextMenu()).toBeNull();
        expect(selectedIds(container)).toEqual(['2']);
    });

    it('leaves the browser its own menu in editable fields', () => {
        const { container } = render(<List />);
        const notPrevented = fireEvent.contextMenu(screen.getByLabelText('Note for Library'));
        expect(notPrevented).toBe(true);
        expect(contextMenu()).toBeNull();
        expect(selectedIds(container)).toEqual([]);
    });

    it('does nothing when the table has no Actions menu', () => {
        render(<List enabled={false} />);
        const notPrevented = fireEvent.contextMenu(screen.getByText('Library'));
        expect(notPrevented).toBe(true);
        expect(contextMenu()).toBeNull();
    });

    it('opens on a long press, and not on a short one or a swipe', () => {
        vi.useFakeTimers();
        const { container } = render(<List />);
        const cell = screen.getByText('Library');
        const touch = (x: number, y: number) => ({ touches: [{ clientX: x, clientY: y }] });

        fireEvent.touchStart(cell, touch(10, 10));
        act(() => void vi.advanceTimersByTime(300));
        fireEvent.touchEnd(cell);
        act(() => void vi.advanceTimersByTime(500));
        expect(contextMenu()).toBeNull();

        fireEvent.touchStart(cell, touch(10, 10));
        fireEvent.touchMove(cell, touch(10, 40));
        act(() => void vi.advanceTimersByTime(600));
        expect(contextMenu()).toBeNull();

        fireEvent.touchStart(cell, touch(10, 10));
        act(() => void vi.advanceTimersByTime(500));
        expect(contextMenu()).not.toBeNull();
        expect(selectedIds(container)).toEqual(['2']);
        // Lifting the finger does not also click the row
        expect(fireEvent.touchEnd(cell)).toBe(false);
    });
});
