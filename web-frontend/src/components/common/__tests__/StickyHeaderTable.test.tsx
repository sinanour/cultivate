import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { StickyHeaderTable } from '../StickyHeaderTable';

const TOOLS_HEIGHT = 140;

/** jsdom has no layout, so give the bars, and the part of the table above its column headers, a height */
function mockHeights() {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const isTools = this.nextElementSibling?.matches('[aria-hidden="true"]:has(> table)');
        const height = isTools ? TOOLS_HEIGHT : Number((this as HTMLElement).dataset?.height ?? 0);
        return { height, width: 0, top: 0, bottom: height, left: 0, right: 0, x: 0, y: 0 } as DOMRect;
    });
}

/** Where the table's header sticks, in pixels from the top of the window */
function renderTop(filterPosition: 'sticky' | 'relative') {
    const { container } = render(
        <>
            <div data-page-bar data-height="57" style={{ position: 'sticky', top: 0 }} />
            <div data-page-bar data-height="59" style={{ position: filterPosition, top: '56px' }} />
            <StickyHeaderTable
                header="Title"
                filter="Filter"
                items={[{ id: '1' }]}
                columnDefinitions={[{ id: 'id', header: 'ID', cell: (item) => item.id }]}
            />
        </>,
    );
    const columnHeaders = container.querySelector('[aria-hidden="true"]:has(> table)')!;
    return parseFloat(columnHeaders.closest<HTMLElement>('[style*="top"]')!.style.top);
}

describe('StickyHeaderTable', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.mocked(window.matchMedia).mockImplementation((query) => ({
            matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList);
    });

    it('sticks the column headers, not the title and filter, below the page bars', () => {
        mockHeights();
        expect(renderTop('sticky')).toBe(56 + 59 - TOOLS_HEIGHT);
    });

    it('ignores page bars that scroll away', () => {
        mockHeights();
        expect(renderTop('relative')).toBe(57 - TOOLS_HEIGHT);
    });

    it('leaves the title and filter to CloudScape on narrow screens, where it already subtracts them', () => {
        mockHeights();
        vi.mocked(window.matchMedia).mockImplementation((query) => ({
            matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList);
        expect(renderTop('relative')).toBe(57);
    });
});

describe('StickyHeaderTable F2', () => {
    interface Row { id: string; name: string }

    const renderEditable = () => {
        const { container } = render(
            <StickyHeaderTable<Row>
                items={[{ id: '1', name: 'Community Hall' }]}
                submitEdit={vi.fn()}
                columnDefinitions={[
                    { id: 'id', header: 'ID', cell: (item) => item.id },
                    {
                        id: 'name',
                        header: 'Name',
                        cell: (item) => item.name,
                        editConfig: { ariaLabel: 'Name', editingCell: (item) => <input defaultValue={item.name} /> },
                    },
                ]}
            />,
        );
        return createWrapper(container).findTable()!;
    };

    it('starts editing the focused cell', () => {
        const table = renderEditable();
        const button = table.findEditCellButton(1, 2)!.getElement();
        button.focus();
        const notPrevented = fireEvent.keyDown(button, { key: 'F2' });
        expect(notPrevented).toBe(false);
        expect(table.findEditingCell()).not.toBeNull();
    });

    it('ignores F2 with modifiers, other keys and cells that are not editable', () => {
        const table = renderEditable();
        const button = table.findEditCellButton(1, 2)!.getElement();
        fireEvent.keyDown(button, { key: 'F2', shiftKey: true });
        fireEvent.keyDown(button, { key: 'F3' });
        fireEvent.keyDown(table.findBodyCell(1, 1)!.getElement(), { key: 'F2' });
        expect(table.findEditingCell()).toBeNull();
    });

    it('leaves an open editor alone', () => {
        const table = renderEditable();
        table.findEditCellButton(1, 2)!.click();
        const input = table.findEditingCell()!.find('input')!.getElement();
        expect(fireEvent.keyDown(input, { key: 'F2' })).toBe(true);
        expect(table.findEditingCell()).not.toBeNull();
    });
});
