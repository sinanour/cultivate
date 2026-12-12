import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StrictMode } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Table from '@cloudscape-design/components/table';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { AreaPicker } from '../pickers';
import { customEdit } from '../inlineEditors';
import { GeographicAreaService } from '../../../services/api/geographic-area.service';

vi.mock('../../../services/api/geographic-area.service');

const areas = [
    { id: 'a1', name: 'Downtown', areaType: 'NEIGHBOURHOOD' },
    { id: 'a2', name: 'Riverside', areaType: 'NEIGHBOURHOOD' },
];

describe('AreaPicker', () => {
    beforeEach(() => vi.clearAllMocks());

    it('shows the current area, enabled, before the options have loaded', async () => {
        vi.mocked(GeographicAreaService.getGeographicAreasFlexible).mockReturnValue(new Promise(() => {}));
        const { container } = render(<AreaPicker value="a1" onChange={vi.fn()} initialLabel="Downtown" />);
        const trigger = createWrapper(container).findSelect()!.findTrigger().getElement();
        expect(trigger.textContent).toBe('Downtown');
        expect(trigger.hasAttribute('disabled')).toBe(false);
    });

    it('does not reload the options when another area is chosen', async () => {
        vi.mocked(GeographicAreaService.getGeographicAreasFlexible).mockImplementation(async () => ({ data: [...areas] }) as never);
        const { container, rerender } = render(<AreaPicker value="a1" onChange={vi.fn()} initialLabel="Downtown" />);
        await act(async () => {});
        const loads = vi.mocked(GeographicAreaService.getGeographicAreasFlexible).mock.calls.length;

        rerender(<AreaPicker value="a2" onChange={vi.fn()} initialLabel="Downtown" />);
        await act(async () => {});
        expect(createWrapper(container).findSelect()!.findTrigger().getElement().textContent).toBe('Riverside');
        expect(GeographicAreaService.getGeographicAreasFlexible).toHaveBeenCalledTimes(loads);
    });

    it('stays closed and unfocused outside a table', async () => {
        vi.mocked(GeographicAreaService.getGeographicAreasFlexible).mockImplementation(async () => ({ data: [...areas] }) as never);
        const { container } = render(<AreaPicker value="a1" onChange={vi.fn()} />);
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        expect(createWrapper(container).findSelect()!.findTrigger().getElement()).toHaveAttribute('aria-expanded', 'false');
        expect(document.body).toHaveFocus();
    });

    it('opens with its filter focused when a table cell enters editing, and closes after a choice', async () => {
        vi.mocked(GeographicAreaService.getGeographicAreasFlexible).mockImplementation(async () => ({ data: [...areas] }) as never);
        const { container } = render(
            <StrictMode>
                <Table
                    items={[{ id: 'a1' }]}
                    submitEdit={vi.fn()}
                    columnDefinitions={[{
                        id: 'area',
                        header: 'Area',
                        cell: (item) => item.id,
                        editConfig: customEdit<{ id: string }>('Area', (i) => i.id, (value, setValue) => (
                            <AreaPicker value={value} onChange={setValue} initialLabel="Downtown" inTableCell />
                        )),
                    }]}
                />
            </StrictMode>
        );
        const table = createWrapper(container).findTable()!;
        await userEvent.click(table.findBodyCell(1, 1)!.getElement());

        const select = createWrapper(table.findEditingCell()!.getElement()).findSelect()!;
        const dropdown = select.findDropdown({ expandToViewport: true });
        await waitFor(() => expect(dropdown.findOpenDropdown()).not.toBeNull());
        expect(select.findFilteringInput({ expandToViewport: true })!.findNativeInput().getElement()).toHaveFocus();

        await waitFor(() => expect(dropdown.findOptionByValue('a2')).not.toBeNull());
        act(() => select.selectOptionByValue('a2', { expandToViewport: true }));
        expect(dropdown.findOpenDropdown()).toBeNull();
        expect(select.findTrigger().getElement().textContent).toBe('Riverside');
    });
});
